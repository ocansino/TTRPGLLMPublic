import { useCallback, useEffect, useState } from 'react';
import {
  forkCampaign,
  getLastTurnUndoPreview,
  getRecoveryCheckpoints,
  getRecoveryHealth,
  restoreRecoveryCheckpoint,
  undoLastCampaignTurn,
} from '../../utils/storytellerApi';
import { Badge, Button, Dialog, EmptyState, Panel, TitleStrip } from '../ui/primitives';

function formatRestoreTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || 'Unknown time';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function formatFileSize(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return 'Unknown size';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function checkpointContext(checkpoint, campaignId) {
  if (!checkpoint.campaignId) return 'Database-wide';
  if (checkpoint.campaignId === campaignId) return 'This campaign';
  return 'Another campaign';
}

export default function RecoveryPanel({
  campaignId,
  campaignName = '',
  disabled = false,
  onRestored,
}) {
  const [health, setHealth] = useState(null);
  const [checkpoints, setCheckpoints] = useState([]);
  const [undoPreview, setUndoPreview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedCheckpoint, setSelectedCheckpoint] = useState(null);
  const [confirmation, setConfirmation] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [undoOpen, setUndoOpen] = useState(false);
  const [undoConfirmation, setUndoConfirmation] = useState('');
  const [undoing, setUndoing] = useState(false);
  const [forkOpen, setForkOpen] = useState(false);
  const [forkName, setForkName] = useState('');
  const [forkConfirmation, setForkConfirmation] = useState('');
  const [forking, setForking] = useState(false);
  const [notice, setNotice] = useState('');

  const loadRecovery = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [healthResult, checkpointResult, undoResult] = await Promise.all([
        getRecoveryHealth(),
        getRecoveryCheckpoints(),
        campaignId
          ? getLastTurnUndoPreview(campaignId)
          : Promise.resolve({ available: false, reason: 'No active campaign.' }),
      ]);
      setHealth(healthResult);
      setCheckpoints(checkpointResult.checkpoints || []);
      setUndoPreview(undoResult);
    } catch (loadError) {
      setError(loadError.message || 'Unable to load restore points.');
    } finally {
      setLoading(false);
    }
  }, [campaignId]);

  useEffect(() => {
    loadRecovery();
  }, [loadRecovery]);

  const closeConfirmation = () => {
    if (restoring) return;
    setSelectedCheckpoint(null);
    setConfirmation('');
  };

  const restoreSelectedCheckpoint = async () => {
    if (!selectedCheckpoint || confirmation !== 'RESTORE') return;
    setRestoring(true);
    setError('');
    setNotice('');
    try {
      const result = await restoreRecoveryCheckpoint(selectedCheckpoint.id);
      setNotice(`Restored ${selectedCheckpoint.label}. Emergency backup ${result.safetyCheckpoint.id.slice(0, 8)} was retained.`);
      setSelectedCheckpoint(null);
      setConfirmation('');
      await onRestored?.(result.campaign);
      await loadRecovery();
    } catch (restoreError) {
      setError(restoreError.message || 'Unable to restore this checkpoint.');
    } finally {
      setRestoring(false);
    }
  };

  const closeUndoConfirmation = () => {
    if (undoing) return;
    setUndoOpen(false);
    setUndoConfirmation('');
  };

  const undoLatestTurn = async () => {
    if (!campaignId || undoConfirmation !== 'UNDO') return;
    setUndoing(true);
    setError('');
    setNotice('');
    try {
      const result = await undoLastCampaignTurn(campaignId);
      setNotice(`Undid “${result.undoneTurn.playerMessage.content}”. The removed turn remains available in the recovery audit.`);
      setUndoOpen(false);
      setUndoConfirmation('');
      await onRestored?.(result.campaign);
      await loadRecovery();
    } catch (undoError) {
      setError(undoError.message || 'Unable to undo the latest turn.');
    } finally {
      setUndoing(false);
    }
  };

  const closeForkConfirmation = () => {
    if (forking) return;
    setForkOpen(false);
    setForkConfirmation('');
  };

  const createCampaignFork = async () => {
    if (!campaignId || forkConfirmation !== 'FORK' || !forkName.trim()) return;
    setForking(true);
    setError('');
    setNotice('');
    try {
      const result = await forkCampaign(campaignId, forkName.trim());
      setNotice(`Created alternate timeline "${result.campaign.campaign.name}". The source campaign remains unchanged.`);
      setForkOpen(false);
      setForkConfirmation('');
      await onRestored?.(result.campaign);
      await loadRecovery();
    } catch (forkError) {
      setError(forkError.message || 'Unable to fork this campaign.');
    } finally {
      setForking(false);
    }
  };

  const databaseHealthy = health?.database?.integrity?.ok;

  return (
    <>
      <Panel className="mb-4 p-4" aria-labelledby="recovery-heading">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <TitleStrip>Chronicle recovery</TitleStrip>
            <h3 id="recovery-heading" className="mt-3 text-lg font-bold uppercase tracking-[0.12em] text-zinc-100">
              Restore points
            </h3>
            <p className="mt-1 max-w-3xl text-sm text-zinc-400">
              Every listed point is a verified copy of the complete campaign database. Restoring rewinds messages,
              mechanics, world state, and campaign metadata together.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge tone={databaseHealthy ? 'default' : 'warning'}>
              {health ? (databaseHealthy ? 'Database healthy' : 'Integrity warning') : 'Checking database'}
            </Badge>
            <Button size="compact" onClick={loadRecovery} disabled={loading || restoring}>Refresh</Button>
          </div>
        </div>

        {health && (
          <div className="mt-4 grid gap-2 text-sm sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded border border-zinc-800 bg-black/35 p-3">
              <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">Available</p>
              <p className="mt-1 font-semibold text-zinc-200">{health.checkpointCount} restore points</p>
            </div>
            <div className="rounded border border-zinc-800 bg-black/35 p-3">
              <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">Retention</p>
              <p className="mt-1 font-semibold text-zinc-200">Newest {health.checkpointLimit}</p>
            </div>
            <div className="rounded border border-zinc-800 bg-black/35 p-3">
              <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">Latest safety point</p>
              <p className="mt-1 font-semibold text-zinc-200">
                {health.latestCheckpoint ? formatRestoreTime(health.latestCheckpoint.createdAt) : 'None yet'}
              </p>
            </div>
            <div className="rounded border border-zinc-800 bg-black/35 p-3">
              <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">Duplicate protection</p>
              <p className="mt-1 font-semibold text-zinc-200">
                {health.idempotency?.enabled ? 'Active' : 'Unavailable'}
              </p>
              {health.idempotency?.pending > 0 && (
                <p className="mt-1 text-xs text-amber-300">{health.idempotency.pending} request in progress</p>
              )}
            </div>
          </div>
        )}

        <div className="mt-4 rounded-lg border border-red-900/60 bg-red-950/20 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="max-w-3xl">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-red-300">Reversible play</p>
              <h4 className="mt-1 font-bold text-zinc-100">Undo Last Turn</h4>
              {undoPreview?.available ? (
                <>
                  <p className="mt-2 text-sm text-zinc-300">“{undoPreview.playerMessage.content}”</p>
                  <p className="mt-1 text-xs text-zinc-500">
                    {formatRestoreTime(undoPreview.playerMessage.createdAt)} · Rewinds to{' '}
                    {formatRestoreTime(undoPreview.checkpoint.createdAt)}
                  </p>
                </>
              ) : (
                <p className="mt-2 text-sm text-zinc-500">
                  {undoPreview?.reason || 'Checking the latest completed turn…'}
                </p>
              )}
            </div>
            <Button
              variant="danger"
              onClick={() => {
                setUndoOpen(true);
                setUndoConfirmation('');
                setError('');
              }}
              disabled={disabled || loading || restoring || undoing || !undoPreview?.available}
            >
              Undo Last Turn
            </Button>
          </div>
        </div>

        <div className="mt-3 rounded-lg border border-zinc-800 bg-black/30 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="max-w-3xl">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-zinc-400">Alternate timeline</p>
              <h4 className="mt-1 font-bold text-zinc-100">Fork Campaign From Here</h4>
              <p className="mt-2 text-sm text-zinc-400">
                Create an independent copy of every session, message, roll, character, relationship, secret, and world
                state. Future changes in either timeline will not affect the other.
              </p>
            </div>
            <Button
              onClick={() => {
                setForkName(`${campaignName || 'Campaign'} — Fork`);
                setForkConfirmation('');
                setForkOpen(true);
                setError('');
              }}
              disabled={disabled || loading || restoring || undoing || forking || !campaignId}
            >
              Fork Campaign
            </Button>
          </div>
        </div>

        {notice && <p className="mt-4 rounded border border-emerald-900/70 bg-emerald-950/30 p-3 text-sm text-emerald-200" role="status">{notice}</p>}
        {error && <p className="mt-4 rounded border border-red-900/70 bg-red-950/35 p-3 text-sm text-red-200" role="alert">{error}</p>}

        <div className="mt-4 grid max-h-[32rem] gap-2 overflow-y-auto pr-1">
          {loading && <p className="py-6 text-center text-sm text-zinc-500">Inspecting restore points…</p>}
          {!loading && checkpoints.map(checkpoint => (
            <article key={checkpoint.id} className="rounded-lg border border-zinc-800 bg-zinc-950/65 p-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="font-semibold text-zinc-100">{checkpoint.label}</h4>
                    <Badge>{checkpointContext(checkpoint, campaignId)}</Badge>
                    {!checkpoint.databaseExists && <Badge tone="warning">File missing</Badge>}
                  </div>
                  <p className="mt-1 text-sm text-zinc-400">
                    {formatRestoreTime(checkpoint.createdAt)} · {formatFileSize(checkpoint.sizeBytes)}
                  </p>
                  <p className="mt-1 break-all text-xs text-zinc-600">
                    {checkpoint.operation} · {checkpoint.id}
                  </p>
                </div>
                <Button
                  variant="danger"
                  size="compact"
                  onClick={() => {
                    setSelectedCheckpoint(checkpoint);
                    setConfirmation('');
                    setError('');
                  }}
                  disabled={disabled || restoring || !checkpoint.databaseExists}
                >
                  Restore
                </Button>
              </div>
            </article>
          ))}
          {!loading && checkpoints.length === 0 && (
            <EmptyState title="No restore points yet">
              A safety point will appear automatically before the next campaign-changing operation.
            </EmptyState>
          )}
        </div>
      </Panel>

      <Dialog
        open={Boolean(selectedCheckpoint)}
        label="Confirm checkpoint restore"
        onClose={closeConfirmation}
        className="w-full max-w-xl p-5"
      >
        <TitleStrip>Destructive recovery action</TitleStrip>
        <h3 className="mt-4 text-xl font-black uppercase tracking-[0.1em] text-red-100">Restore the complete chronicle?</h3>
        <p className="mt-3 text-sm leading-6 text-zinc-300">
          This will replace the current database with <strong>{selectedCheckpoint?.label}</strong> from{' '}
          {formatRestoreTime(selectedCheckpoint?.createdAt)}. Changes made after that point will disappear from the
          active chronicle. An emergency copy of the current database will be created first.
        </p>
        <label className="mt-4 block text-xs font-semibold uppercase tracking-[0.18em] text-zinc-400">
          Type RESTORE to continue
          <input
            value={confirmation}
            onChange={event => setConfirmation(event.target.value)}
            disabled={restoring}
            autoComplete="off"
            className="mt-2 w-full rounded border border-zinc-700 bg-black/60 p-3 text-base normal-case tracking-normal text-zinc-100 focus:border-red-500 focus:outline-none"
          />
        </label>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button onClick={closeConfirmation} disabled={restoring}>Cancel</Button>
          <Button
            variant="danger"
            onClick={restoreSelectedCheckpoint}
            disabled={restoring || confirmation !== 'RESTORE'}
          >
            {restoring ? 'Restoring…' : 'Restore chronicle'}
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={forkOpen}
        label="Confirm Campaign Fork"
        onClose={closeForkConfirmation}
        className="w-full max-w-xl p-5"
      >
        <TitleStrip>Create an alternate timeline</TitleStrip>
        <h3 className="mt-4 text-xl font-black uppercase tracking-[0.1em] text-zinc-100">Fork this campaign from here?</h3>
        <p className="mt-3 text-sm leading-6 text-zinc-300">
          The fork begins as a complete copy of the current chronicle. It receives new internal IDs and its own audit
          history, so play in the fork cannot overwrite <strong>{campaignName || 'the source campaign'}</strong>.
        </p>
        <label className="mt-4 block text-xs font-semibold uppercase tracking-[0.18em] text-zinc-400">
          Alternate timeline name
          <input
            value={forkName}
            onChange={event => setForkName(event.target.value)}
            disabled={forking}
            maxLength={120}
            autoComplete="off"
            className="mt-2 w-full rounded border border-zinc-700 bg-black/60 p-3 text-base normal-case tracking-normal text-zinc-100 focus:border-red-500 focus:outline-none"
          />
        </label>
        <label className="mt-4 block text-xs font-semibold uppercase tracking-[0.18em] text-zinc-400">
          Type FORK to continue
          <input
            value={forkConfirmation}
            onChange={event => setForkConfirmation(event.target.value)}
            disabled={forking}
            autoComplete="off"
            className="mt-2 w-full rounded border border-zinc-700 bg-black/60 p-3 text-base normal-case tracking-normal text-zinc-100 focus:border-red-500 focus:outline-none"
          />
        </label>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button onClick={closeForkConfirmation} disabled={forking}>Cancel</Button>
          <Button
            variant="danger"
            onClick={createCampaignFork}
            disabled={forking || !forkName.trim() || forkConfirmation !== 'FORK'}
          >
            {forking ? 'Forking…' : 'Create alternate timeline'}
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={undoOpen}
        label="Confirm Undo Last Turn"
        onClose={closeUndoConfirmation}
        className="w-full max-w-xl p-5"
      >
        <TitleStrip>Rewind the active chronicle</TitleStrip>
        <h3 className="mt-4 text-xl font-black uppercase tracking-[0.1em] text-red-100">Undo the latest completed turn?</h3>
        <p className="mt-3 text-sm leading-6 text-zinc-300">
          The active campaign will rewind to immediately before <strong>“{undoPreview?.playerMessage?.content}”</strong>.
          Its player message, Storyteller narration, rolls, and events will leave the active timeline but remain preserved
          in a permanent reversal audit. An emergency backup will be created first.
        </p>
        <label className="mt-4 block text-xs font-semibold uppercase tracking-[0.18em] text-zinc-400">
          Type UNDO to continue
          <input
            value={undoConfirmation}
            onChange={event => setUndoConfirmation(event.target.value)}
            disabled={undoing}
            autoComplete="off"
            className="mt-2 w-full rounded border border-zinc-700 bg-black/60 p-3 text-base normal-case tracking-normal text-zinc-100 focus:border-red-500 focus:outline-none"
          />
        </label>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button onClick={closeUndoConfirmation} disabled={undoing}>Cancel</Button>
          <Button
            variant="danger"
            onClick={undoLatestTurn}
            disabled={undoing || undoConfirmation !== 'UNDO'}
          >
            {undoing ? 'Undoing…' : 'Undo turn'}
          </Button>
        </div>
      </Dialog>
    </>
  );
}
