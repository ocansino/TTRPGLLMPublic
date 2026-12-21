import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const directory = mkdtempSync(path.join(os.tmpdir(), 'storyteller-idempotency-'));
process.env.STORYTELLER_DATABASE_PATH = path.join(directory, 'campaign.db');
process.env.STORYTELLER_CHECKPOINT_DIRECTORY = path.join(directory, 'restore-points');
process.env.STORYTELLER_API_PORT = '0';

const database = await import('../server/database.js');
const recovery = await import('../server/recovery.js');
const { server } = await import('../server.js');
if (!server.listening) await once(server, 'listening');
const address = server.address();
const baseUrl = `http://127.0.0.1:${address.port}`;

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .filter(key => key !== 'requestId')
        .sort()
        .map(key => [key, canonicalize(value[key])]),
    );
  }
  return value;
}

function requestHash(payload) {
  return createHash('sha256').update(JSON.stringify(canonicalize(payload))).digest('hex');
}

async function postJson(route, payload, { includeHeader = true } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (includeHeader && payload.requestId) headers['Idempotency-Key'] = payload.requestId;
  const response = await fetch(`${baseUrl}${route}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return {
    status: response.status,
    replayed: response.headers.get('idempotency-replayed'),
    body: await response.json(),
  };
}

test('protected mutations reserve, replay, and reject reused request ids', async () => {
  const activeResponse = await fetch(`${baseUrl}/api/campaigns/active`);
  const active = await activeResponse.json();
  const campaignId = active.campaign.id;
  const db = database.getDatabase();

  const missingId = await postJson(`/api/campaigns/${campaignId}/turn`, {
    provider: 'openai',
    playerMessage: 'This must not start.',
    prompt: 'This must not start.',
    sceneIndex: 1,
  }, { includeHeader: false });
  assert.equal(missingId.status, 400);
  assert.match(missingId.body.error, /requires a request id/i);
  assert.equal(
    db.prepare(`SELECT COUNT(*) AS count FROM messages
      WHERE session_id = ? AND role = 'player'`).get(active.activeSession.id).count,
    0,
  );

  const cachedTurnRequestId = randomUUID();
  const cachedTurnPayload = {
    requestId: cachedTurnRequestId,
    provider: 'openai',
    playerMessage: 'Replay this cached turn.',
    prompt: 'Replay this cached turn.',
    sceneIndex: 1,
  };
  const cachedTurnRecord = {
    requestId: cachedTurnRequestId,
    operation: `campaign_turn:${campaignId}`,
    campaignId,
    requestHash: requestHash(cachedTurnPayload),
  };
  database.beginIdempotencyRequest(cachedTurnRecord);
  database.completeIdempotencyRequest({
    ...cachedTurnRecord,
    responseStatus: 200,
    response: { cachedTurn: true },
  });
  const cachedTurn = await postJson(`/api/campaigns/${campaignId}/turn`, cachedTurnPayload);
  assert.equal(cachedTurn.status, 200);
  assert.equal(cachedTurn.replayed, 'true');
  assert.deepEqual(cachedTurn.body, { cachedTurn: true });
  assert.equal(
    db.prepare(`SELECT COUNT(*) AS count FROM messages
      WHERE session_id = ? AND role = 'player'`).get(active.activeSession.id).count,
    0,
  );

  const rollRequestId = randomUUID();
  const rollPayload = {
    requestId: rollRequestId,
    label: 'Idempotent test roll',
    poolDescription: 'Resolve once',
    normalDice: [8, 7],
    hungerDice: [],
    difficulty: 1,
  };
  const firstRoll = await postJson(`/api/campaigns/${campaignId}/rolls`, rollPayload);
  assert.equal(firstRoll.status, 201);
  assert.equal(firstRoll.replayed, 'false');
  const checkpointsAfterFirstRoll = recovery.listDatabaseCheckpoints().length;
  const rollCountAfterFirst = db.prepare('SELECT COUNT(*) AS count FROM roll_records WHERE campaign_id = ?')
    .get(campaignId).count;
  const eventCountAfterFirst = db.prepare(`SELECT COUNT(*) AS count FROM events
    WHERE campaign_id = ? AND type = 'roll_resolved'`).get(campaignId).count;

  const repeatedRoll = await postJson(`/api/campaigns/${campaignId}/rolls`, rollPayload);
  assert.equal(repeatedRoll.status, 201);
  assert.equal(repeatedRoll.replayed, 'true');
  assert.deepEqual(repeatedRoll.body, firstRoll.body);
  assert.equal(recovery.listDatabaseCheckpoints().length, checkpointsAfterFirstRoll);
  assert.equal(
    db.prepare('SELECT COUNT(*) AS count FROM roll_records WHERE campaign_id = ?').get(campaignId).count,
    rollCountAfterFirst,
  );
  assert.equal(
    db.prepare(`SELECT COUNT(*) AS count FROM events
      WHERE campaign_id = ? AND type = 'roll_resolved'`).get(campaignId).count,
    eventCountAfterFirst,
  );
  assert.equal(
    database.inspectIdempotencyRequest({
      requestId: rollRequestId,
      operation: `roll_resolution:${campaignId}`,
      requestHash: requestHash(rollPayload),
    }).state,
    'completed',
  );

  const changedRoll = await postJson(`/api/campaigns/${campaignId}/rolls`, {
    ...rollPayload,
    difficulty: 2,
  });
  assert.equal(changedRoll.status, 409);
  assert.match(changedRoll.body.error, /different request data/i);

  const pendingRequestId = randomUUID();
  const pendingPayload = {
    requestId: pendingRequestId,
    label: 'Pending duplicate',
    poolDescription: 'Pending once',
    normalDice: [6],
    hungerDice: [],
    difficulty: 1,
  };
  database.beginIdempotencyRequest({
    requestId: pendingRequestId,
    operation: `roll_resolution:${campaignId}`,
    campaignId,
    requestHash: requestHash(pendingPayload),
  });
  const pendingDuplicate = await postJson(`/api/campaigns/${campaignId}/rolls`, pendingPayload);
  assert.equal(pendingDuplicate.status, 409);
  assert.equal(pendingDuplicate.body.status, 'in_progress');

  const failedRequestId = randomUUID();
  const missingCampaignRoute = `/api/campaigns/${randomUUID()}/rolls`;
  const failedPayload = {
    requestId: failedRequestId,
    label: 'Missing campaign roll',
    poolDescription: 'Cannot resolve',
    normalDice: [8],
    hungerDice: [],
    difficulty: 1,
  };
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const failedOnce = await postJson(missingCampaignRoute, failedPayload);
    assert.equal(failedOnce.status, 500);
    const failedAgain = await postJson(missingCampaignRoute, failedPayload);
    assert.equal(failedAgain.status, 500);
    assert.equal(failedAgain.replayed, 'true');
    assert.deepEqual(failedAgain.body, failedOnce.body);
  } finally {
    console.error = originalConsoleError;
  }

  const advanceRequestId = randomUUID();
  const advancePayload = {
    requestId: advanceRequestId,
    provider: 'manual',
    minutes: 5,
    reason: 'Verify exactly-once offscreen advancement.',
    summary: 'Five minutes pass.',
    proposals: [{ type: 'event', summary: 'The idempotent clock test completed.' }],
  };
  const firstAdvance = await postJson(`/api/campaigns/${campaignId}/offscreen-apply`, advancePayload);
  assert.equal(firstAdvance.status, 200);
  const actionCountAfterAdvance = db.prepare('SELECT COUNT(*) AS count FROM action_records WHERE campaign_id = ?')
    .get(campaignId).count;
  const repeatedAdvance = await postJson(`/api/campaigns/${campaignId}/offscreen-apply`, advancePayload);
  assert.equal(repeatedAdvance.status, 200);
  assert.equal(repeatedAdvance.replayed, 'true');
  assert.deepEqual(repeatedAdvance.body, firstAdvance.body);
  assert.equal(
    db.prepare('SELECT COUNT(*) AS count FROM action_records WHERE campaign_id = ?').get(campaignId).count,
    actionCountAfterAdvance,
  );

  const exportResponse = await postJson(`/api/campaigns/${campaignId}/export`, {});
  assert.equal(exportResponse.status, 200);
  const importRequestId = randomUUID();
  const importPayload = { ...exportResponse.body, requestId: importRequestId };
  const campaignCountBeforeImport = db.prepare('SELECT COUNT(*) AS count FROM campaigns').get().count;
  const firstImport = await postJson('/api/campaigns/import', importPayload);
  assert.equal(firstImport.status, 201);
  const campaignCountAfterImport = db.prepare('SELECT COUNT(*) AS count FROM campaigns').get().count;
  assert.equal(campaignCountAfterImport, campaignCountBeforeImport + 1);
  const repeatedImport = await postJson('/api/campaigns/import', importPayload);
  assert.equal(repeatedImport.status, 201);
  assert.equal(repeatedImport.replayed, 'true');
  assert.equal(repeatedImport.body.campaign.id, firstImport.body.campaign.id);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM campaigns').get().count, campaignCountAfterImport);

  database.closeDatabaseForTests();
  const reopenedRecord = database.inspectIdempotencyRequest({
    requestId: rollRequestId,
    operation: `roll_resolution:${campaignId}`,
    requestHash: requestHash(rollPayload),
  });
  assert.equal(reopenedRecord.state, 'completed');
  assert.equal(reopenedRecord.responseStatus, 201);
});

test.after(async () => {
  await new Promise(resolve => server.close(resolve));
  database.closeDatabaseForTests();
  rmSync(directory, { recursive: true, force: true });
});
