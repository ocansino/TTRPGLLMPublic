import { useEffect, useMemo, useState } from 'react';

const emptyStart = { title: '', type: 'physical', stakes: '' };
const emptyCheck = {
  targetId: '',
  actionLabel: '',
  actorPoolLabel: '',
  actorPoolDice: 1,
  targetPoolLabel: '',
  targetPoolDice: 1,
  mutual: true,
  tracker: 'health',
  damageType: 'superficial',
  actorBonus: 0,
  targetBonus: 0,
};

function latestCheck(conflict) {
  return conflict?.checks?.length ? conflict.checks[conflict.checks.length - 1] : null;
}

export default function ConflictPanel({
  actors = [],
  conflict,
  configuration,
  pendingRoll,
  disabled,
  onStart,
  onRequestCheck,
  onResolveDamage,
  onAdvance,
  onEnd,
}) {
  const [startDraft, setStartDraft] = useState(emptyStart);
  const [participants, setParticipants] = useState({});
  const [checkDraft, setCheckDraft] = useState(emptyCheck);
  const [damageDrafts, setDamageDrafts] = useState({});
  const [endDraft, setEndDraft] = useState({ outcome: 'victory', consequences: '' });
  const current = conflict?.participants?.[conflict.activeIndex] || null;
  const currentActor = actors.find(actor => actor.id === current?.actorEntityId) || null;
  const opponents = conflict?.participants?.filter(item => item.actorEntityId !== current?.actorEntityId) || [];
  const conflictId = conflict?.id || '';
  const conflictRound = conflict?.round || 0;
  const conflictActiveIndex = conflict?.activeIndex || 0;
  const currentActorId = current?.actorEntityId || '';
  const defaultTargetId = opponents[0]?.actorEntityId || '';
  const defaultTracker = conflict?.defaultTracker || 'health';
  const check = latestCheck(conflict);
  const unresolvedDamage = conflict?.checks?.flatMap(item => item.damageSuggestions || []).filter(item => item.status === 'pending') || [];
  const typeOptions = configuration?.types || [];
  const recommendedRounds = conflict?.recommendedRounds || configuration?.recommendedRounds || 3;

  useEffect(() => {
    if (!conflictId || !currentActorId) return;
    setCheckDraft(draft => ({
      ...emptyCheck,
      targetId: defaultTargetId,
      tracker: defaultTracker,
      actorPoolLabel: draft.actorPoolLabel,
      targetPoolLabel: draft.targetPoolLabel,
    }));
  }, [conflictId, conflictRound, conflictActiveIndex, currentActorId, defaultTargetId, defaultTracker]);

  const selectedParticipants = useMemo(() => actors
    .filter(actor => participants[actor.id]?.selected)
    .map(actor => ({
      actorId: actor.id,
      initiative: participants[actor.id]?.initiative === '' ? undefined : Number(participants[actor.id]?.initiative),
    })), [actors, participants]);

  if (!configuration) return null;

  if (!conflict) {
    return (
      <details className="conflict-panel conflict-panel--inactive">
        <summary><span>Conflict procedure</span><strong>Begin a structured conflict</strong></summary>
        <form className="conflict-start" onSubmit={event => {
          event.preventDefault();
          onStart({ ...startDraft, participants: selectedParticipants });
        }}>
          <div className="conflict-form-grid">
            <label>Title<input value={startDraft.title} onChange={event => setStartDraft(draft => ({ ...draft, title: event.target.value }))} placeholder="The bouncers bar the way" /></label>
            <label>Type<select value={startDraft.type} onChange={event => setStartDraft(draft => ({ ...draft, type: event.target.value }))}>{typeOptions.map(type => <option key={type.key} value={type.key}>{type.label}</option>)}</select></label>
          </div>
          <label>Stakes<textarea value={startDraft.stakes} onChange={event => setStartDraft(draft => ({ ...draft, stakes: event.target.value }))} placeholder="If the coterie loses, the bouncers call Robert and deny entry." /></label>
          <fieldset className="conflict-participant-picker">
            <legend>Participants and initiative</legend>
            <p>{configuration.initiative?.label || 'System initiative'} is derived from each sheet. Enter a value only to override it.</p>
            <div>
              {actors.map(actor => (
                <label key={actor.id}>
                  <input type="checkbox" checked={Boolean(participants[actor.id]?.selected)} onChange={event => setParticipants(current => ({ ...current, [actor.id]: { ...current[actor.id], selected: event.target.checked, initiative: current[actor.id]?.initiative ?? '' } }))} />
                  <span>{actor.name}<small>{actor.type}</small></span>
                  <input aria-label={`${actor.name} initiative override`} type="number" min="-20" max="40" value={participants[actor.id]?.initiative ?? ''} onChange={event => setParticipants(current => ({ ...current, [actor.id]: { ...current[actor.id], initiative: event.target.value } }))} placeholder="auto" disabled={!participants[actor.id]?.selected} />
                </label>
              ))}
            </div>
          </fieldset>
          <button type="submit" disabled={disabled || selectedParticipants.length < 2}>Begin conflict</button>
        </form>
      </details>
    );
  }

  const pendingConflictRoll = pendingRoll?.activation?.kind === 'conflict_opposed_check';
  const canMove = !disabled && !pendingRoll && !conflict.checks.some(item => item.status === 'pending') && unresolvedDamage.length === 0;

  return (
    <section className="conflict-panel conflict-panel--active" aria-label="Active conflict">
      <div className="conflict-heading">
        <div><p>Structured conflict</p><h3>{conflict.title}</h3><span>{conflict.type} · round {conflict.round} of about {recommendedRounds}</span></div>
        <strong>{current?.actor || 'No actor'} acts</strong>
      </div>
      <p className="conflict-stakes"><span>Stakes</span>{conflict.stakes}</p>
      <ol className="conflict-order" aria-label="Initiative order">
        {conflict.participants.map((participant, index) => (
          <li key={participant.actorEntityId} className={index === conflict.activeIndex ? 'is-active' : ''}>
            <span>{index + 1}</span><strong>{participant.actor}</strong><small>{participant.initiative} · {participant.initiativeSource}</small>
          </li>
        ))}
      </ol>

      {check && (
        <article className={`conflict-check conflict-check--${check.status}`}>
          <div><p>Latest opposed check</p><h4>{check.actionLabel}</h4></div>
          <div className="conflict-check-score">
            <span><strong>{check.results?.actor?.successes ?? '—'}</strong>{check.actor}</span>
            <b>vs</b>
            <span><strong>{check.results?.target?.successes ?? '—'}</strong>{check.target}</span>
          </div>
          {check.status === 'pending' && <p>{pendingConflictRoll ? `${pendingRoll.actor}'s physical dice are required below.` : 'Resolving the opposed pools…'}</p>}
          {check.status === 'resolved' && <p>{check.result === 'tie' ? 'The exchange tied.' : `${check.winner} won by ${check.margin}.`}</p>}
          {(check.damageSuggestions || []).map(suggestion => {
            const draft = damageDrafts[suggestion.id] || { amount: suggestion.rawDamage, reason: '' };
            return (
              <div key={suggestion.id} className={`conflict-damage-suggestion is-${suggestion.status}`}>
                <div><strong>{suggestion.recipient}: {suggestion.rawDamage} raw {suggestion.damageType} {suggestion.tracker}</strong><span>{suggestion.status === 'pending' ? 'Storyteller decision required' : suggestion.status}</span></div>
                {suggestion.status === 'pending' && (
                  <div>
                    <label>Raw damage<input aria-label={`${suggestion.recipient} raw damage`} type="number" min="1" max="20" value={draft.amount} onChange={event => setDamageDrafts(currentDrafts => ({ ...currentDrafts, [suggestion.id]: { ...draft, amount: event.target.value } }))} /></label>
                    <label>Reason / ruling<input aria-label={`${suggestion.recipient} damage ruling`} value={draft.reason} onChange={event => setDamageDrafts(currentDrafts => ({ ...currentDrafts, [suggestion.id]: { ...draft, reason: event.target.value } }))} placeholder="Optional when applying; required to waive" /></label>
                    <button type="button" disabled={disabled || Boolean(pendingRoll)} onClick={() => onResolveDamage(check.id, { suggestionId: suggestion.id, action: 'apply', amount: Number(draft.amount), reason: draft.reason })}>Apply damage</button>
                    <button type="button" className="is-quiet" disabled={disabled || Boolean(pendingRoll) || draft.reason.trim().length < 3} onClick={() => onResolveDamage(check.id, { suggestionId: suggestion.id, action: 'waive', reason: draft.reason })}>Waive</button>
                  </div>
                )}
              </div>
            );
          })}
        </article>
      )}

      <details className="conflict-action" open={!check || canMove}>
        <summary>Resolve {current?.actor || 'current participant'}'s action</summary>
        <form onSubmit={event => {
          event.preventDefault();
          onRequestCheck({
            actorId: current.actorEntityId,
            targetId: checkDraft.targetId,
            actionLabel: checkDraft.actionLabel,
            actorRoll: { poolLabel: checkDraft.actorPoolLabel, poolDice: Number(checkDraft.actorPoolDice) },
            targetRoll: { poolLabel: checkDraft.targetPoolLabel, poolDice: Number(checkDraft.targetPoolDice) },
            mutual: checkDraft.mutual,
            tracker: checkDraft.tracker,
            damageType: checkDraft.damageType,
            actorBonus: Number(checkDraft.actorBonus),
            targetBonus: Number(checkDraft.targetBonus),
          });
        }}>
          <div className="conflict-form-grid conflict-form-grid--three">
            <label>Opponent<select value={checkDraft.targetId} onChange={event => setCheckDraft(draft => ({ ...draft, targetId: event.target.value }))}>{opponents.map(item => <option key={item.actorEntityId} value={item.actorEntityId}>{item.actor}</option>)}</select></label>
            <label>Action<input value={checkDraft.actionLabel} onChange={event => setCheckDraft(draft => ({ ...draft, actionLabel: event.target.value }))} placeholder="Force past the bouncers" /></label>
            <label className="conflict-checkbox"><input type="checkbox" checked={checkDraft.mutual} onChange={event => setCheckDraft(draft => ({ ...draft, mutual: event.target.checked }))} />Opponent can cause harm on a win</label>
          </div>
          <div className="conflict-side-pools">
            <fieldset><legend>{currentActor?.name || current.actor} pool</legend><label>Pool name<input value={checkDraft.actorPoolLabel} onChange={event => setCheckDraft(draft => ({ ...draft, actorPoolLabel: event.target.value }))} placeholder="Charisma + Persuasion" /></label><label>Dice<input type="number" min="1" max="20" value={checkDraft.actorPoolDice} onChange={event => setCheckDraft(draft => ({ ...draft, actorPoolDice: event.target.value }))} /></label><label>Damage bonus<input type="number" min="0" max="10" value={checkDraft.actorBonus} onChange={event => setCheckDraft(draft => ({ ...draft, actorBonus: event.target.value }))} /></label></fieldset>
            <fieldset><legend>{opponents.find(item => item.actorEntityId === checkDraft.targetId)?.actor || 'Opponent'} pool</legend><label>Pool name<input value={checkDraft.targetPoolLabel} onChange={event => setCheckDraft(draft => ({ ...draft, targetPoolLabel: event.target.value }))} placeholder="Composure + Insight" /></label><label>Dice<input type="number" min="1" max="20" value={checkDraft.targetPoolDice} onChange={event => setCheckDraft(draft => ({ ...draft, targetPoolDice: event.target.value }))} /></label><label>Damage bonus<input type="number" min="0" max="10" value={checkDraft.targetBonus} onChange={event => setCheckDraft(draft => ({ ...draft, targetBonus: event.target.value }))} /></label></fieldset>
          </div>
          <div className="conflict-form-grid">
            <label>Consequence track<select value={checkDraft.tracker} onChange={event => setCheckDraft(draft => ({ ...draft, tracker: event.target.value }))}><option value="health">Health</option><option value="willpower">Willpower</option></select></label>
            <label>Damage type<select value={checkDraft.damageType} onChange={event => setCheckDraft(draft => ({ ...draft, damageType: event.target.value }))}><option value="superficial">Superficial</option><option value="aggravated">Aggravated</option></select></label>
          </div>
          <button type="submit" disabled={disabled || Boolean(pendingRoll) || !checkDraft.targetId}>Request opposed check</button>
        </form>
      </details>

      <div className="conflict-controls">
        <button type="button" disabled={!canMove} onClick={() => onAdvance({})}>Next participant</button>
        {conflict.round >= recommendedRounds && <span>Resolve or materially change the conflict now; the recommended length has been reached.</span>}
      </div>
      <details className="conflict-end">
        <summary>End conflict and record consequences</summary>
        <form onSubmit={event => { event.preventDefault(); onEnd(endDraft); }}>
          <label>Outcome<select value={endDraft.outcome} onChange={event => setEndDraft(draft => ({ ...draft, outcome: event.target.value }))}><option value="victory">Victory</option><option value="defeat">Defeat</option><option value="truce">Truce</option><option value="withdrawal">Withdrawal</option><option value="interrupted">Interrupted</option><option value="other">Other</option></select></label>
          <label>Scene consequence<textarea value={endDraft.consequences} onChange={event => setEndDraft(draft => ({ ...draft, consequences: event.target.value }))} placeholder="The coterie gains entry, but Robert is warned and the club remembers the threat." /></label>
          <button type="submit" disabled={!canMove || endDraft.consequences.trim().length < 3}>End conflict</button>
        </form>
      </details>
    </section>
  );
}
