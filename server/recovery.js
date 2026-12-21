import { createHash, randomUUID } from 'node:crypto';
import {
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  closeDatabase,
  getCampaignState,
  getDatabase,
  getDatabasePath,
  getOrCreateActiveCampaign,
  listRecoveryAuditEvents,
  recordRecoveryEvent,
  restoreRecoveryAuditEvents,
} from './database.js';

const CHECKPOINT_FORMAT_VERSION = 1;
const configuredCheckpointLimit = Number.parseInt(process.env.STORYTELLER_CHECKPOINT_LIMIT || '40', 10);
const CHECKPOINT_LIMIT = Number.isInteger(configuredCheckpointLimit)
  ? Math.min(200, Math.max(5, configuredCheckpointLimit))
  : 40;
const CHECKPOINT_DIRECTORY = process.env.STORYTELLER_CHECKPOINT_DIRECTORY
  || path.join(path.dirname(getDatabasePath()), 'checkpoints');

function cleanText(value, maxLength = 240) {
  return String(value || '').trim().slice(0, maxLength);
}

function checkpointTimestamp(value = new Date()) {
  return value.toISOString().replace(/[:.]/g, '-');
}

function checkpointMetadataFiles() {
  if (!existsSync(CHECKPOINT_DIRECTORY)) return [];
  return readdirSync(CHECKPOINT_DIRECTORY)
    .filter(name => name.endsWith('.json'))
    .map(name => path.join(CHECKPOINT_DIRECTORY, name));
}

function readCheckpointMetadata(metadataPath) {
  try {
    const metadata = JSON.parse(readFileSync(metadataPath, 'utf8'));
    if (
      metadata?.formatVersion !== CHECKPOINT_FORMAT_VERSION
      || !metadata.id
      || !metadata.databaseFile
      || path.basename(metadata.databaseFile) !== metadata.databaseFile
      || !metadata.databaseFile.endsWith('.db')
    ) {
      return null;
    }
    return {
      ...metadata,
      metadataPath,
      databasePath: path.join(CHECKPOINT_DIRECTORY, metadata.databaseFile),
    };
  } catch {
    return null;
  }
}

function publicCheckpoint(metadata) {
  const databaseExists = existsSync(metadata.databasePath);
  return {
    id: metadata.id,
    formatVersion: metadata.formatVersion,
    createdAt: metadata.createdAt,
    operation: metadata.operation,
    label: metadata.label,
    campaignId: metadata.campaignId || null,
    sessionId: metadata.sessionId || null,
    sourceDatabase: metadata.sourceDatabase,
    databaseFile: metadata.databaseFile,
    sizeBytes: metadata.sizeBytes,
    sha256: metadata.sha256,
    integrity: metadata.integrity,
    schemaMigrations: metadata.schemaMigrations || [],
    databaseExists,
  };
}

function findCheckpointMetadata(checkpointId) {
  return checkpointMetadataFiles()
    .map(readCheckpointMetadata)
    .filter(Boolean)
    .find(item => item.id === checkpointId) || null;
}

async function sha256File(filePath) {
  const digest = createHash('sha256');
  await new Promise((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on('data', chunk => digest.update(chunk));
    stream.on('end', resolve);
    stream.on('error', reject);
  });
  return digest.digest('hex');
}

function verifySqliteFile(filePath) {
  if (!existsSync(filePath)) return { ok: false, result: 'missing' };
  let verificationDatabase;
  try {
    verificationDatabase = new Database(filePath, { readonly: true, fileMustExist: true });
    verificationDatabase.pragma('foreign_keys = ON');
    const result = verificationDatabase.pragma('quick_check', { simple: true });
    return { ok: result === 'ok', result: String(result || 'unknown') };
  } catch (error) {
    return { ok: false, result: error.message || 'Unable to open checkpoint.' };
  } finally {
    verificationDatabase?.close();
  }
}

function writeMetadataAtomically(metadataPath, metadata) {
  const temporaryPath = `${metadataPath}.partial`;
  writeFileSync(temporaryPath, `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
  renameSync(temporaryPath, metadataPath);
}

function pruneOldCheckpoints() {
  const checkpoints = checkpointMetadataFiles()
    .map(readCheckpointMetadata)
    .filter(Boolean)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  for (const checkpoint of checkpoints.slice(CHECKPOINT_LIMIT)) {
    rmSync(checkpoint.databasePath, { force: true });
    rmSync(checkpoint.metadataPath, { force: true });
  }
}

export function getCheckpointDirectory() {
  return CHECKPOINT_DIRECTORY;
}

export function listDatabaseCheckpoints({ campaignId = null } = {}) {
  return checkpointMetadataFiles()
    .map(readCheckpointMetadata)
    .filter(Boolean)
    .filter(metadata => !campaignId || metadata.campaignId === campaignId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(publicCheckpoint);
}

export async function verifyDatabaseCheckpoint(checkpointId) {
  const metadata = findCheckpointMetadata(checkpointId);
  if (!metadata) throw new Error('Checkpoint not found.');

  const integrity = verifySqliteFile(metadata.databasePath);
  const sha256 = integrity.ok ? await sha256File(metadata.databasePath) : null;
  const hashMatches = Boolean(sha256 && sha256 === metadata.sha256);
  return {
    ...publicCheckpoint(metadata),
    verifiedAt: new Date().toISOString(),
    integrity,
    hashMatches,
    actualSha256: sha256,
    valid: integrity.ok && hashMatches,
  };
}

function removeDatabaseSidecars(databasePath) {
  rmSync(`${databasePath}-wal`, { force: true });
  rmSync(`${databasePath}-shm`, { force: true });
}

export async function restoreDatabaseCheckpoint(checkpointId, {
  eventType = 'checkpoint_restored',
  eventSummary,
  eventPayload = {},
} = {}) {
  const metadata = findCheckpointMetadata(checkpointId);
  if (!metadata) throw new Error('Checkpoint not found.');

  const verification = await verifyDatabaseCheckpoint(checkpointId);
  if (!verification.valid) {
    throw new Error('Checkpoint failed integrity verification and cannot be restored.');
  }

  const preservedRecoveryEvents = listRecoveryAuditEvents();
  const activeDatabasePath = getDatabasePath();
  const activeDirectory = path.dirname(activeDatabasePath);
  mkdirSync(activeDirectory, { recursive: true });
  const restoreId = randomUUID();
  const stagedDatabasePath = path.join(activeDirectory, `.restore-${restoreId}.db.partial`);
  const rescueDatabasePath = path.join(activeDirectory, `.restore-${restoreId}.db.rescue`);

  copyFileSync(metadata.databasePath, stagedDatabasePath);
  const stagedIntegrity = verifySqliteFile(stagedDatabasePath);
  const stagedSha256 = stagedIntegrity.ok ? await sha256File(stagedDatabasePath) : null;
  if (!stagedIntegrity.ok || stagedSha256 !== metadata.sha256) {
    rmSync(stagedDatabasePath, { force: true });
    throw new Error('The staged restore copy failed verification.');
  }

  let safetyCheckpoint;
  try {
    safetyCheckpoint = await createDatabaseCheckpoint({
      operation: 'pre_restore_safety',
      label: `Emergency backup before restoring ${metadata.label || metadata.id}`,
      campaignId: metadata.campaignId || null,
      sessionId: metadata.sessionId || null,
    });
  } catch (error) {
    rmSync(stagedDatabasePath, { force: true });
    throw error;
  }

  let activeDatabaseMoved = false;
  try {
    closeDatabase();
    renameSync(activeDatabasePath, rescueDatabasePath);
    activeDatabaseMoved = true;
    removeDatabaseSidecars(activeDatabasePath);
    renameSync(stagedDatabasePath, activeDatabasePath);

    const restoredDatabase = getDatabase();
    const restoredIntegrity = restoredDatabase.pragma('quick_check', { simple: true });
    if (restoredIntegrity !== 'ok') {
      throw new Error(`Restored database failed its integrity check: ${restoredIntegrity || 'unknown error'}.`);
    }

    const restoredCampaignId = metadata.campaignId
      && restoredDatabase.prepare('SELECT id FROM campaigns WHERE id = ?').get(metadata.campaignId)
      ? metadata.campaignId
      : restoredDatabase.prepare(`SELECT id FROM campaigns
        WHERE status = 'active'
        ORDER BY updated_at DESC
        LIMIT 1`).get()?.id;
    if (!restoredCampaignId) throw new Error('The restored database contains no active campaign.');

    const restoredAt = new Date().toISOString();
    restoreRecoveryAuditEvents(preservedRecoveryEvents, restoredCampaignId);
    const auditEvent = recordRecoveryEvent({
      campaignId: restoredCampaignId,
      checkpointId: metadata.id,
      checkpointCreatedAt: metadata.createdAt,
      safetyCheckpointId: safetyCheckpoint.id,
      restoredAt,
      type: eventType,
      summary: eventSummary,
      payload: eventPayload,
    });
    const campaign = getCampaignState(restoredCampaignId) || getOrCreateActiveCampaign();

    rmSync(rescueDatabasePath, { force: true });
    return {
      restored: true,
      restoredAt,
      checkpoint: publicCheckpoint(metadata),
      safetyCheckpoint,
      auditEvent,
      campaign,
    };
  } catch (error) {
    closeDatabase();
    if (activeDatabaseMoved) {
      removeDatabaseSidecars(activeDatabasePath);
      rmSync(activeDatabasePath, { force: true });
      if (existsSync(rescueDatabasePath)) renameSync(rescueDatabasePath, activeDatabasePath);
    }
    rmSync(stagedDatabasePath, { force: true });
    getDatabase();
    throw new Error(`Restore failed; the pre-restore database was kept active. ${error.message || ''}`.trim());
  }
}

function compactAuditText(value, maxLength = 4000) {
  return String(value || '').trim().slice(0, maxLength);
}

export function getLastTurnUndoPreview(campaignId) {
  const db = getDatabase();
  const campaign = db.prepare('SELECT id FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaign) throw new Error('Campaign not found.');

  const playerMessage = db.prepare(`SELECT m.* FROM messages m
    JOIN sessions s ON s.id = m.session_id
    WHERE s.campaign_id = ? AND m.role = 'player' AND m.status = 'complete'
    ORDER BY m.created_at DESC, m.sequence_number DESC
    LIMIT 1`).get(campaignId);
  if (!playerMessage) {
    return { available: false, reason: 'No completed player turn is available to undo.' };
  }

  const checkpoint = listDatabaseCheckpoints({ campaignId })
    .find(item => (
      item.operation === 'campaign_turn'
      && item.databaseExists
      && item.createdAt <= playerMessage.created_at
    ));
  if (!checkpoint) {
    return { available: false, reason: 'No pre-turn restore point exists for the latest completed turn.' };
  }

  const storytellerMessage = db.prepare(`SELECT * FROM messages
    WHERE session_id = ? AND sequence_number > ? AND role = 'storyteller' AND status = 'complete'
    ORDER BY sequence_number
    LIMIT 1`).get(playerMessage.session_id, playerMessage.sequence_number);

  return {
    available: true,
    checkpoint,
    playerMessage: {
      id: playerMessage.id,
      content: playerMessage.content,
      createdAt: playerMessage.created_at,
    },
    storytellerMessage: storytellerMessage ? {
      id: storytellerMessage.id,
      content: storytellerMessage.content,
      createdAt: storytellerMessage.created_at,
    } : null,
  };
}

function captureChangesAfterCheckpoint(campaignId, checkpointCreatedAt) {
  const db = getDatabase();
  const messages = db.prepare(`SELECT m.id, m.sequence_number, m.role, m.content, m.provider, m.model, m.status, m.created_at,
      s.id AS session_id, s.title AS session_title
    FROM messages m
    JOIN sessions s ON s.id = m.session_id
    WHERE s.campaign_id = ? AND m.created_at >= ?
    ORDER BY m.created_at, m.sequence_number
    LIMIT 100`).all(campaignId, checkpointCreatedAt).map(row => ({
    id: row.id,
    sessionId: row.session_id,
    sessionTitle: row.session_title,
    sequenceNumber: row.sequence_number,
    role: row.role,
    content: compactAuditText(row.content),
    provider: row.provider,
    model: row.model,
    status: row.status,
    createdAt: row.created_at,
  }));
  const events = db.prepare(`SELECT * FROM events
    WHERE campaign_id = ? AND created_at >= ? AND provenance <> 'recovery_restore'
    ORDER BY created_at, id
    LIMIT 200`).all(campaignId, checkpointCreatedAt).map(row => ({
    id: row.id,
    occurredAt: row.occurred_at,
    type: row.type,
    summary: compactAuditText(row.summary, 2000),
    payload: (() => {
      try {
        return JSON.parse(row.payload_json || '{}');
      } catch {
        return {};
      }
    })(),
    provenance: row.provenance,
    createdAt: row.created_at,
  }));
  const rolls = db.prepare(`SELECT id, label, pool_description, result_json, ownership, created_at
    FROM roll_records
    WHERE campaign_id = ? AND created_at >= ?
    ORDER BY created_at, id
    LIMIT 100`).all(campaignId, checkpointCreatedAt).map(row => ({
    id: row.id,
    label: row.label,
    poolDescription: row.pool_description,
    result: (() => {
      try {
        return JSON.parse(row.result_json || '{}');
      } catch {
        return {};
      }
    })(),
    ownership: row.ownership,
    createdAt: row.created_at,
  }));

  return { messages, events, rolls };
}

export async function undoLastCampaignTurn(campaignId) {
  const preview = getLastTurnUndoPreview(campaignId);
  if (!preview.available) throw new Error(preview.reason);

  const reversedChanges = captureChangesAfterCheckpoint(campaignId, preview.checkpoint.createdAt);
  const playerIntent = compactAuditText(preview.playerMessage.content, 240);
  const result = await restoreDatabaseCheckpoint(preview.checkpoint.id, {
    eventType: 'turn_undone',
    eventSummary: `Undid player turn: ${playerIntent || 'Untitled player action'}`,
    eventPayload: {
      operation: 'undo_last_turn',
      playerMessageId: preview.playerMessage.id,
      playerIntent,
      reversedChanges,
    },
  });

  return {
    ...result,
    undoneTurn: {
      playerMessage: preview.playerMessage,
      storytellerMessage: preview.storytellerMessage,
      reversedMessageCount: reversedChanges.messages.length,
      reversedEventCount: reversedChanges.events.length,
      reversedRollCount: reversedChanges.rolls.length,
    },
  };
}

export function getDatabaseRecoveryHealth() {
  const db = getDatabase();
  const quickCheck = db.pragma('quick_check', { simple: true });
  const checkpoints = listDatabaseCheckpoints();
  const idempotencyCounts = Object.fromEntries(
    db.prepare(`SELECT status, COUNT(*) AS count FROM idempotency_requests
      GROUP BY status`).all().map(row => [row.status, row.count]),
  );
  return {
    database: {
      file: path.basename(getDatabasePath()),
      integrity: {
        ok: quickCheck === 'ok',
        result: String(quickCheck || 'unknown'),
      },
    },
    checkpointDirectory: CHECKPOINT_DIRECTORY,
    checkpointLimit: CHECKPOINT_LIMIT,
    checkpointCount: checkpoints.length,
    latestCheckpoint: checkpoints[0] || null,
    idempotency: {
      enabled: true,
      pending: idempotencyCounts.pending || 0,
      completed: idempotencyCounts.completed || 0,
      failed: idempotencyCounts.failed || 0,
    },
  };
}

export async function createDatabaseCheckpoint({
  operation,
  label,
  campaignId = null,
  sessionId = null,
} = {}) {
  const cleanOperation = cleanText(operation, 80);
  if (!cleanOperation) throw new Error('Checkpoint operation is required.');

  const db = getDatabase();
  const sourceIntegrity = db.pragma('quick_check', { simple: true });
  if (sourceIntegrity !== 'ok') {
    throw new Error(`The active campaign database failed its integrity check: ${sourceIntegrity || 'unknown error'}.`);
  }

  mkdirSync(CHECKPOINT_DIRECTORY, { recursive: true });
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const stem = `checkpoint-${checkpointTimestamp(new Date(createdAt))}-${id}`;
  const databaseFile = `${stem}.db`;
  const metadataFile = `${stem}.json`;
  const databasePath = path.join(CHECKPOINT_DIRECTORY, databaseFile);
  const partialDatabasePath = `${databasePath}.partial`;
  const metadataPath = path.join(CHECKPOINT_DIRECTORY, metadataFile);

  try {
    await db.backup(partialDatabasePath);
    const integrity = verifySqliteFile(partialDatabasePath);
    if (!integrity.ok) throw new Error(`Checkpoint verification failed: ${integrity.result}.`);
    renameSync(partialDatabasePath, databasePath);

    const metadata = {
      formatVersion: CHECKPOINT_FORMAT_VERSION,
      id,
      createdAt,
      operation: cleanOperation,
      label: cleanText(label || cleanOperation),
      campaignId: cleanText(campaignId, 120) || null,
      sessionId: cleanText(sessionId, 120) || null,
      sourceDatabase: path.basename(getDatabasePath()),
      databaseFile,
      sizeBytes: statSync(databasePath).size,
      sha256: await sha256File(databasePath),
      integrity: integrity.result,
      schemaMigrations: db.prepare('SELECT id FROM schema_migrations ORDER BY applied_at, id').all().map(row => row.id),
    };
    writeMetadataAtomically(metadataPath, metadata);
    pruneOldCheckpoints();
    return publicCheckpoint({ ...metadata, metadataPath, databasePath });
  } catch (error) {
    rmSync(partialDatabasePath, { force: true });
    rmSync(databasePath, { force: true });
    rmSync(metadataPath, { force: true });
    throw error;
  }
}
