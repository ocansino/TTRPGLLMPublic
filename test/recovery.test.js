import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';

const directory = mkdtempSync(path.join(os.tmpdir(), 'storyteller-recovery-'));
const checkpointDirectory = path.join(directory, 'restore-points');
process.env.STORYTELLER_DATABASE_PATH = path.join(directory, 'campaign.db');
process.env.STORYTELLER_CHECKPOINT_DIRECTORY = checkpointDirectory;
process.env.STORYTELLER_CHECKPOINT_LIMIT = '5';

const database = await import('../server/database.js');
const recovery = await import('../server/recovery.js');

test('database checkpoints are consistent, discoverable, verified, and retained', async () => {
  const firstCampaign = database.createCampaign({ name: 'Checkpoint Chronicle' });
  const firstCheckpoint = await recovery.createDatabaseCheckpoint({
    operation: 'campaign_turn',
    label: 'Before test turn',
    campaignId: firstCampaign.campaign.id,
    sessionId: firstCampaign.activeSession.id,
  });

  assert.equal(firstCheckpoint.operation, 'campaign_turn');
  assert.equal(firstCheckpoint.campaignId, firstCampaign.campaign.id);
  assert.equal(firstCheckpoint.integrity, 'ok');
  assert.equal(firstCheckpoint.databaseExists, true);
  assert.ok(firstCheckpoint.sha256);
  assert.ok(existsSync(path.join(checkpointDirectory, firstCheckpoint.databaseFile)));

  const listed = recovery.listDatabaseCheckpoints({ campaignId: firstCampaign.campaign.id });
  assert.equal(listed.length, 1);
  assert.equal(listed[0].id, firstCheckpoint.id);

  const verification = await recovery.verifyDatabaseCheckpoint(firstCheckpoint.id);
  assert.equal(verification.integrity.ok, true);
  assert.equal(verification.hashMatches, true);
  assert.equal(verification.valid, true);

  const secondCampaign = database.createCampaign({ name: 'Created After Checkpoint' });
  const checkpointDatabase = new Database(
    path.join(checkpointDirectory, firstCheckpoint.databaseFile),
    { readonly: true, fileMustExist: true },
  );
  assert.equal(
    checkpointDatabase.prepare('SELECT COUNT(*) AS count FROM campaigns').get().count,
    1,
  );
  checkpointDatabase.close();

  const health = recovery.getDatabaseRecoveryHealth();
  assert.equal(health.database.integrity.ok, true);
  assert.equal(health.checkpointCount, 1);
  assert.equal(health.latestCheckpoint.id, firstCheckpoint.id);

  const restored = await recovery.restoreDatabaseCheckpoint(firstCheckpoint.id);
  assert.equal(restored.restored, true);
  assert.equal(restored.checkpoint.id, firstCheckpoint.id);
  assert.equal(restored.safetyCheckpoint.operation, 'pre_restore_safety');
  assert.equal(restored.campaign.campaign.id, firstCampaign.campaign.id);
  assert.equal(database.getCampaignState(secondCampaign.campaign.id), null);
  assert.equal(restored.auditEvent.type, 'checkpoint_restored');
  assert.equal(
    restored.campaign.world.events.some(event => (
      event.type === 'checkpoint_restored'
      && event.payload.checkpointId === firstCheckpoint.id
      && event.payload.safetyCheckpointId === restored.safetyCheckpoint.id
    )),
    true,
  );

  const safetyDatabase = new Database(
    path.join(checkpointDirectory, restored.safetyCheckpoint.databaseFile),
    { readonly: true, fileMustExist: true },
  );
  assert.equal(safetyDatabase.prepare('SELECT COUNT(*) AS count FROM campaigns').get().count, 2);
  safetyDatabase.close();

  appendFileSync(path.join(checkpointDirectory, firstCheckpoint.databaseFile), 'tampered');
  const tamperedVerification = await recovery.verifyDatabaseCheckpoint(firstCheckpoint.id);
  assert.equal(tamperedVerification.hashMatches, false);
  assert.equal(tamperedVerification.valid, false);

  for (let index = 0; index < 6; index += 1) {
    await recovery.createDatabaseCheckpoint({
      operation: 'retention_test',
      label: `Retention checkpoint ${index + 1}`,
      campaignId: firstCampaign.campaign.id,
    });
  }

  const retained = recovery.listDatabaseCheckpoints();
  assert.equal(retained.length, 5);
  assert.ok(retained.every(checkpoint => checkpoint.databaseExists));
  assert.equal(retained.some(checkpoint => checkpoint.id === firstCheckpoint.id), false);

  const undoCampaign = database.createCampaign({ name: 'Undo Chronicle' });
  const initialSceneSummary = undoCampaign.world.sceneState.summary;
  const completeTestTurn = async (playerMessage, storytellerReply, sceneSummary) => {
    await recovery.createDatabaseCheckpoint({
      operation: 'campaign_turn',
      label: 'Before resolving a player turn',
      campaignId: undoCampaign.campaign.id,
      sessionId: undoCampaign.activeSession.id,
    });
    const pending = database.startPlayerTurn({
      campaignId: undoCampaign.campaign.id,
      playerMessage,
      provider: 'openai',
      model: 'test-model',
    });
    const updates = database.prepareWorldUpdates(undoCampaign.campaign.id, [
      {
        type: 'scene_state',
        summary: sceneSummary,
        recentBeats: [sceneSummary],
      },
      {
        type: 'clock',
        name: 'Masquerade Attention',
        delta: 1,
      },
      {
        type: 'event',
        summary: sceneSummary,
      },
    ]);
    return database.completePlayerTurn({
      campaignId: undoCampaign.campaign.id,
      playerMessageId: pending.messageId,
      storytellerReply,
      summaryContent: sceneSummary,
      provider: 'openai',
      model: 'test-model',
      playerMessage,
      acceptedUpdates: updates.accepted,
      rejectedUpdates: updates.rejected,
    });
  };

  await completeTestTurn(
    'I inspect the sealed archive.',
    'Dust shifts as the archive door opens.',
    'Iris Vale opens the sealed archive.',
  );
  await completeTestTurn(
    'I take the black ledger.',
    'The ledger feels cold in Iris Vale’s hand.',
    'Iris Vale removes the black ledger.',
  );

  const latestUndoPreview = recovery.getLastTurnUndoPreview(undoCampaign.campaign.id);
  assert.equal(latestUndoPreview.available, true);
  assert.equal(latestUndoPreview.playerMessage.content, 'I take the black ledger.');

  const firstUndo = await recovery.undoLastCampaignTurn(undoCampaign.campaign.id);
  assert.equal(firstUndo.auditEvent.type, 'turn_undone');
  assert.equal(firstUndo.undoneTurn.playerMessage.content, 'I take the black ledger.');
  assert.ok(firstUndo.undoneTurn.reversedMessageCount >= 2);
  assert.ok(firstUndo.undoneTurn.reversedEventCount >= 1);
  assert.equal(firstUndo.campaign.world.sceneState.summary, 'Iris Vale opens the sealed archive.');
  assert.equal(firstUndo.campaign.messages.some(message => message.content === 'I take the black ledger.'), false);
  assert.equal(
    firstUndo.auditEvent.payload.reversedChanges.messages.some(message => message.content === 'I take the black ledger.'),
    true,
  );

  const previousUndoPreview = recovery.getLastTurnUndoPreview(undoCampaign.campaign.id);
  assert.equal(previousUndoPreview.available, true);
  assert.equal(previousUndoPreview.playerMessage.content, 'I inspect the sealed archive.');

  const secondUndo = await recovery.undoLastCampaignTurn(undoCampaign.campaign.id);
  assert.equal(secondUndo.campaign.world.sceneState.summary, initialSceneSummary);
  assert.equal(secondUndo.campaign.messages.some(message => message.content === 'I inspect the sealed archive.'), false);
  const undoAuditEvents = secondUndo.campaign.world.events.filter(event => event.type === 'turn_undone');
  assert.equal(undoAuditEvents.length, 2);
  assert.ok(undoAuditEvents.some(event => event.payload.playerIntent === 'I take the black ledger.'));
  assert.ok(undoAuditEvents.some(event => event.payload.playerIntent === 'I inspect the sealed archive.'));

  const noUndoPreview = recovery.getLastTurnUndoPreview(undoCampaign.campaign.id);
  assert.equal(noUndoPreview.available, false);
});

test.after(() => {
  database.closeDatabaseForTests();
  rmSync(directory, { recursive: true, force: true });
});
