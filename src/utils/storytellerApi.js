async function postJsonToStorytellerApi(path, payload, { headers = {}, signal } = {}) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(payload),
    signal,
  });

  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || 'Storyteller API request failed.');
    error.status = response.status;
    error.code = data.code || 'request_failed';
    error.category = data.category || 'server';
    error.retryable = data.retryable === true;
    error.response = data;
    throw error;
  }

  return data;
}

const inFlightIdempotentRequests = new Map();

function createRequestId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `request-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function stableRequestValue(value) {
  if (Array.isArray(value)) return value.map(stableRequestValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value).sort().map(key => [key, stableRequestValue(value[key])]),
    );
  }
  return value;
}

function postIdempotentJsonToStorytellerApi(path, payload, { requestId: explicitRequestId, signal } = {}) {
  const fingerprint = `${path}:${JSON.stringify(stableRequestValue(payload))}`;
  const existing = inFlightIdempotentRequests.get(fingerprint);
  if (existing) return existing;

  const requestId = explicitRequestId || payload.requestId || createRequestId();
  const requestPayload = { ...payload, requestId };
  const send = () => postJsonToStorytellerApi(path, requestPayload, {
    headers: { 'Idempotency-Key': requestId },
    signal,
  });
  const pending = (async () => {
    try {
      return await send();
    } catch (error) {
      if (error instanceof TypeError && !signal?.aborted) return send();
      throw error;
    }
  })().finally(() => {
    if (inFlightIdempotentRequests.get(fingerprint) === pending) {
      inFlightIdempotentRequests.delete(fingerprint);
    }
  });
  inFlightIdempotentRequests.set(fingerprint, pending);
  return pending;
}

async function postToStorytellerApi(path, payload) {
  const data = await postJsonToStorytellerApi(path, payload);
  return data.text;
}

async function getFromStorytellerApi(path) {
  const response = await fetch(path);
  const data = await response.json();

  if (!response.ok) {
    const error = new Error(data.error || 'Storyteller API request failed.');
    error.status = response.status;
    error.code = data.code || 'request_failed';
    error.category = data.category || 'server';
    error.retryable = data.retryable === true;
    error.response = data;
    throw error;
  }

  return data;
}

export function generateStorytellerReply(provider, prompt) {
  return postToStorytellerApi('/api/storyteller', { provider, prompt });
}

export function summarizeExchange(provider, playerMessage, storytellerReply) {
  return postToStorytellerApi('/api/summary', {
    provider,
    playerMessage,
    storytellerReply,
  });
}

export function getActiveCampaign() {
  return getFromStorytellerApi('/api/campaigns/active');
}

export function getCampaigns() {
  return getFromStorytellerApi('/api/campaigns');
}

export function openCampaign(campaignId) {
  return postJsonToStorytellerApi(`/api/campaigns/${encodeURIComponent(campaignId)}/open`, {});
}

export function archiveCampaign(campaignId) {
  return postJsonToStorytellerApi(`/api/campaigns/${encodeURIComponent(campaignId)}/archive`, {});
}

export function getGameSystems() {
  return getFromStorytellerApi('/api/game-systems');
}

export function getProviderCatalog() {
  return getFromStorytellerApi('/api/providers');
}

export function getRecoveryHealth() {
  return getFromStorytellerApi('/api/recovery/health');
}

export function getRecoveryCheckpoints() {
  return getFromStorytellerApi('/api/recovery/checkpoints');
}

export function restoreRecoveryCheckpoint(checkpointId) {
  return postJsonToStorytellerApi(
    `/api/recovery/checkpoints/${encodeURIComponent(checkpointId)}/restore`,
    { confirmation: 'RESTORE' },
  );
}

export function getLastTurnUndoPreview(campaignId) {
  return getFromStorytellerApi(`/api/campaigns/${encodeURIComponent(campaignId)}/undo-last-turn`);
}

export function undoLastCampaignTurn(campaignId) {
  return postJsonToStorytellerApi(
    `/api/campaigns/${encodeURIComponent(campaignId)}/undo-last-turn`,
    { confirmation: 'UNDO' },
  );
}

export function forkCampaign(campaignId, name) {
  return postJsonToStorytellerApi(
    `/api/campaigns/${encodeURIComponent(campaignId)}/fork`,
    { confirmation: 'FORK', name },
  );
}

export function getSessionJournal(campaignId, sessionId = '') {
  const query = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
  return getFromStorytellerApi(`/api/campaigns/${campaignId}/journal${query}`);
}

export function generateAfterActionReport(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/after-action-report`, payload);
}

export function generatePreviouslyOn(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/previously-on`, payload);
}

export function generateSessionPrep(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/session-prep`, payload);
}

export function updateJournalEntryCuration(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/journal-curation`, payload);
}

export function createCampaign(name, gamePackageId = 'vampire-the-masquerade-5th') {
  return postJsonToStorytellerApi('/api/campaigns', {
    name,
    gamePackageId,
  });
}

export function updateCampaignGameSystem(campaignId, gamePackageId) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/game-system`, { gamePackageId });
}

export function updateCampaignReviewSettings(campaignId, reviewHighRiskTurns) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/review-settings`, { reviewHighRiskTurns });
}

export function updateCampaignRuntimeSettings(campaignId, settings) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/runtime-settings`, settings);
}

export function resolvePendingTurnReview(campaignId, reviewId, decision, note = '') {
  return postIdempotentJsonToStorytellerApi(
    `/api/campaigns/${campaignId}/turn-reviews/${reviewId}/${decision}`,
    { note },
  );
}

export function createCampaignSession(campaignId, title) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/sessions`, { title });
}

export function playCampaignTurn(campaignId, payload) {
  return postIdempotentJsonToStorytellerApi(`/api/campaigns/${campaignId}/turn`, payload);
}

export function startCampaignTurn(campaignId, payload) {
  const requestId = createRequestId();
  return {
    requestId,
    promise: postIdempotentJsonToStorytellerApi(
      `/api/campaigns/${campaignId}/turn`,
      payload,
      { requestId },
    ),
  };
}

export function getCampaignTurnStatus(campaignId, requestId) {
  return getFromStorytellerApi(
    `/api/campaigns/${encodeURIComponent(campaignId)}/turn-requests/${encodeURIComponent(requestId)}/status`,
  );
}

export function cancelCampaignTurn(campaignId, requestId) {
  return postJsonToStorytellerApi(
    `/api/campaigns/${encodeURIComponent(campaignId)}/turn-requests/${encodeURIComponent(requestId)}/cancel`,
    {},
  );
}

export function advanceWorld(campaignId, payload) {
  return postIdempotentJsonToStorytellerApi(`/api/campaigns/${campaignId}/world-advance`, payload);
}

export function proposeOffscreenUpdate(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/offscreen-proposal`, payload);
}

export function applyOffscreenUpdate(campaignId, payload) {
  return postIdempotentJsonToStorytellerApi(`/api/campaigns/${campaignId}/offscreen-apply`, payload);
}

export function exportCampaign(campaignId) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/export`, {});
}

export function importCampaign(payload) {
  return postIdempotentJsonToStorytellerApi('/api/campaigns/import', payload);
}

export function recordManualRoll(campaignId, payload) {
  return postIdempotentJsonToStorytellerApi(`/api/campaigns/${campaignId}/rolls`, payload);
}

export function createManualRollRequest(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/roll-requests`, payload);
}

export function createManualRouseCheckRequest(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/rouse-checks`, payload);
}

export function createSheetActivationRequest(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/sheet-activations`, payload);
}

export function createMendSuperficialHealthRequest(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/mend-superficial-health`, payload);
}

export function createMendAggravatedHealthRequest(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/mend-aggravated-health`, payload);
}

export function recoverCharacterWillpower(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/recover-willpower`, payload);
}

export function applyCharacterDamage(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/damage`, payload);
}

export function updatePlayerState(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/player-state`, payload);
}

export function importCharacterSheet(campaignId, payload) {
  return postIdempotentJsonToStorytellerApi(`/api/campaigns/${campaignId}/character-sheets/import`, payload);
}

export function updateCharacterSheetState(campaignId, actorId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/character-sheets/${actorId}/state`, payload);
}

export function createCharacterEffect(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/character-effects`, payload);
}

export function createBeastTrigger(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/beast-triggers`, payload);
}

export function resolveBeastTrigger(campaignId, triggerId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/beast-triggers/${triggerId}/resolve`, payload);
}

export function createConflict(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/conflicts`, payload);
}

export function requestConflictOpposedCheck(campaignId, conflictId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/conflicts/${conflictId}/opposed-checks`, payload);
}

export function resolveConflictDamage(campaignId, conflictId, checkId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/conflicts/${conflictId}/opposed-checks/${checkId}/damage`, payload);
}

export function advanceConflictTurn(campaignId, conflictId, payload = {}) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/conflicts/${conflictId}/advance`, payload);
}

export function endConflict(campaignId, conflictId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/conflicts/${conflictId}/end`, payload);
}

export function resolveCharacterEffect(campaignId, effectId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/character-effects/${effectId}/resolve`, payload);
}

export function importLoreSource(campaignId, payload) {
  return postIdempotentJsonToStorytellerApi(`/api/campaigns/${campaignId}/lore-sources/import`, payload);
}

export function previewLoreSourceRefresh(campaignId, sourceId) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/lore-sources/${sourceId}/refresh-preview`, {});
}

export function refreshLoreSourceFromFile(campaignId, sourceId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/lore-sources/${sourceId}/refresh`, payload);
}

export function updateSceneState(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/scene-state`, payload);
}

export function upsertAgenda(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/agendas`, payload);
}

export function updateActorIntentProfile(campaignId, actorId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/actors/${actorId}`, payload);
}

export function updateRelationshipMemory(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/relationship-memories`, payload);
}

export function upsertChroniclePlanningItem(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/planning-items`, payload);
}

export function upsertCampaignNote(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/notes`, payload);
}

export function createCharacterProgressionRecord(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/progression`, payload);
}

export function createKnownFact(campaignId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/knowledge`, payload);
}

export function updateKnownFact(campaignId, factId, payload) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/knowledge/${factId}`, payload);
}

export function acknowledgeAttentionItem(campaignId, itemId, payload = {}) {
  return postJsonToStorytellerApi(`/api/campaigns/${campaignId}/attention/${encodeURIComponent(itemId)}/acknowledge`, payload);
}
