import http from 'node:http';
import { createHash } from 'node:crypto';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import {
  acknowledgeAttentionItem,
  advanceWorld,
  archiveCampaign,
  beginIdempotencyRequest,
  completePlayerTurn,
  completeIdempotencyRequest,
  createPendingTurnReview,
  createKnownFact,
  createPausedRoll,
  createManualRollRequest,
  createManualRouseCheckRequest,
  createPausedRouseCheck,
  createSheetActivationRequest,
  createMendSuperficialHealthRequest,
  createMendAggravatedHealthRequest,
  createCampaign,
  createCampaignSession,
  createCharacterEffect,
  createBeastTrigger,
  createConflict,
  consumeMatchingManualRoll,
  exportCampaign,
  failIdempotencyRequest,
  failPlayerTurn,
  forkCampaign,
  getCampaignState,
  getPreviouslyOnJournal,
  getSessionJournal,
  getOrCreateActiveCampaign,
  importCampaign,
  importLoreSource,
  inspectIdempotencyRequest,
  listCampaigns,
  openCampaign,
  prepareWorldUpdates,
  preparePostRouseWorldUpdates,
  previewLoreSourceRefresh,
  recordRoll,
  recordRouseCheck,
  refreshLoreSourceFromFile,
  resolvePendingTurnReview,
  resolveCharacterEffect,
  resolveBeastTrigger,
  resolveBeastResistanceRoll,
  requestConflictOpposedCheck,
  resolveConflictOpposedRoll,
  resolveConflictDamage,
  advanceConflictTurn,
  endConflict,
  retrieveRelevantLore,
  restartFailedPlayerTurn,
  getPendingRollRequest,
  importCharacterSheet,
  applyCharacterDamage,
  applyMendSuperficialHealth,
  applyMendAggravatedHealth,
  recoverCharacterWillpower,
  updateCharacterSheetState,
  updateJournalEntryCuration,
  updateCampaignGamePackage,
  updateCampaignReviewSettings,
  updateCampaignRuntimeSettings,
  updateActorIntentProfile,
  createCharacterProgressionRecord,
  upsertCampaignNote,
  upsertChroniclePlanningItem,
  updateRelationshipMemory,
  startPlayerTurn,
  updatePlayerState,
  updateSceneState,
  updateKnownFact,
  upsertAgenda,
} from './server/database.js';
import { getGameSystem, listGameSystems } from './server/gameSystems/index.js';
import {
  buildDirectorPrompt,
  buildDirectorRepairPrompt,
  buildWorldAdvancePrompt,
  parseDirectorResponse,
  parseWorldAdvanceResponse,
} from './server/director.js';
import {
  createDatabaseCheckpoint,
  getDatabaseRecoveryHealth,
  getLastTurnUndoPreview,
  listDatabaseCheckpoints,
  restoreDatabaseCheckpoint,
  undoLastCampaignTurn,
  verifyDatabaseCheckpoint,
} from './server/recovery.js';
import {
  narrationGuardRepairReason,
  narrationValidationReport,
  safeDirectorFallback,
  validatePlayerFacingNarration,
} from './server/narrationGuard.js';
import { classifyHighRiskTurn, highRiskReviewReport } from './server/highRiskReview.js';
import {
  getDefaultModel,
  getModelPricing,
  providerCatalog,
  resolveProviderModel,
} from './server/providerConfig.js';
import {
  PayloadTooLargeError,
  ProviderError,
  RequestValidationError,
  normalizeHttpError,
} from './server/errors.js';

dotenv.config();

const port = Number(process.env.STORYTELLER_API_PORT || 3001);
const deterministicProviderEnabled = process.env.STORYTELLER_ENABLE_TEST_PROVIDER === 'true';
const requestLimitBytes = Math.max(64 * 1024, Number(process.env.STORYTELLER_REQUEST_LIMIT_BYTES) || 1024 * 1024);
const importLimitBytes = Math.max(requestLimitBytes, Number(process.env.STORYTELLER_IMPORT_LIMIT_BYTES) || 10 * 1024 * 1024);
const promptLimitChars = Math.max(10_000, Number(process.env.STORYTELLER_PROMPT_LIMIT_CHARS) || 250_000);
const playerMessageLimitChars = Math.max(1_000, Number(process.env.STORYTELLER_PLAYER_MESSAGE_LIMIT_CHARS) || 12_000);
const deterministicProviderState = {
  script: [],
  calls: [],
};

let providerTimeoutMs = Math.max(1_000, Number(process.env.STORYTELLER_PROVIDER_TIMEOUT_MS) || 60_000);
const turnExecutions = new Map();
const turnExecutionRetentionMs = 5 * 60_000;
const turnProgressStages = {
  retrieving_context: 'Retrieving campaign context',
  checking_mechanics: 'Checking deterministic mechanics',
  directing_scene: 'Directing the scene',
  validating_consequences: 'Validating consequences',
  saving_turn: 'Saving the turn',
};

class TurnCancelledError extends Error {
  constructor(message = 'The Storyteller turn was cancelled.') {
    super(message);
    this.name = 'TurnCancelledError';
    this.code = 'turn_cancelled';
    this.statusCode = 499;
    this.category = 'provider';
    this.retryable = true;
  }
}

class ProviderTimeoutError extends Error {
  constructor(timeoutMs) {
    super(`The Storyteller provider did not respond within ${Math.ceil(timeoutMs / 1000)} seconds.`);
    this.name = 'ProviderTimeoutError';
    this.code = 'provider_timeout';
    this.statusCode = 504;
    this.category = 'provider';
    this.retryable = true;
  }
}

function beginTurnExecution(campaignId, requestId) {
  const controller = new AbortController();
  const execution = {
    campaignId,
    requestId,
    controller,
    signal: controller.signal,
    status: 'in_progress',
    stage: 'retrieving_context',
    stageLabel: turnProgressStages.retrieving_context,
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    setStage(stage) {
      if (this.status !== 'in_progress' || !turnProgressStages[stage]) return;
      this.stage = stage;
      this.stageLabel = turnProgressStages[stage];
      this.updatedAt = new Date().toISOString();
    },
    throwIfAborted() {
      if (this.signal.aborted) throw new TurnCancelledError();
    },
  };
  turnExecutions.set(requestId, execution);
  return execution;
}

function publicTurnExecution(execution) {
  if (!execution) return null;
  return {
    requestId: execution.requestId,
    campaignId: execution.campaignId,
    status: execution.status,
    stage: execution.stage,
    stageLabel: execution.stageLabel,
    startedAt: execution.startedAt,
    updatedAt: execution.updatedAt,
    error: execution.error || null,
  };
}

function finishTurnExecution(execution, status, error = null) {
  if (!execution) return;
  execution.status = status;
  execution.updatedAt = new Date().toISOString();
  execution.error = error?.message || null;
  const timer = setTimeout(() => {
    if (turnExecutions.get(execution.requestId) === execution) turnExecutions.delete(execution.requestId);
  }, turnExecutionRetentionMs);
  timer.unref?.();
}

function isInterruptedError(error) {
  return error instanceof TurnCancelledError || error instanceof ProviderTimeoutError || error?.name === 'AbortError';
}

function rethrowIfInterrupted(error) {
  if (isInterruptedError(error)) throw error;
}

export function configureDeterministicProvider(script = []) {
  if (!deterministicProviderEnabled) {
    throw new Error('The deterministic provider is only available when STORYTELLER_ENABLE_TEST_PROVIDER=true.');
  }
  if (!Array.isArray(script)) {
    throw new Error('The deterministic provider script must be an array.');
  }
  deterministicProviderState.script = script.map(entry => (
    typeof entry === 'string' ? { text: entry } : { ...entry }
  ));
  deterministicProviderState.calls = [];
}

export function inspectDeterministicProvider() {
  return {
    calls: deterministicProviderState.calls.map(call => ({ ...call })),
    remainingResponses: deterministicProviderState.script.length,
  };
}

export function configureProviderTimeoutForTests(timeoutMs) {
  if (!deterministicProviderEnabled) {
    throw new Error('Provider timeout overrides are only available when the deterministic provider is enabled.');
  }
  providerTimeoutMs = Math.max(10, Number(timeoutMs) || 60_000);
}

function getGameSystemForCampaignState(state) {
  return getGameSystem(state?.campaign?.gamePackageId);
}

function getGameSystemForCampaign(campaignId) {
  return getGameSystemForCampaignState(getCampaignState(campaignId));
}

const checkpointedCampaignMutations = new Map([
  ['sessions', ['session_start', 'Before starting a session']],
  ['turn', ['campaign_turn', 'Before resolving a player turn']],
  ['world-advance', ['world_advance', 'Before advancing the world']],
  ['offscreen-apply', ['offscreen_apply', 'Before applying off-screen changes']],
  ['journal-curation', ['journal_curation', 'Before editing the journal']],
  ['game-system', ['game_system_change', 'Before changing the game system']],
  ['rolls', ['roll_resolution', 'Before resolving a roll']],
  ['roll-requests', ['roll_request', 'Before creating a roll request']],
  ['rouse-checks', ['rouse_check', 'Before creating a Rouse check']],
  ['sheet-activations', ['sheet_activation', 'Before activating a sheet power']],
  ['mend-superficial-health', ['health_mend', 'Before mending health']],
  ['mend-aggravated-health', ['aggravated_health_mend', 'Before mending aggravated health']],
  ['recover-willpower', ['willpower_recovery', 'Before recovering Willpower']],
  ['player-state', ['player_state_change', 'Before changing player state']],
  ['character-sheets', ['character_sheet_change', 'Before changing a character sheet']],
  ['character-effects', ['character_effect_change', 'Before changing a condition or temporary effect']],
  ['beast-triggers', ['beast_trigger_change', 'Before resolving a Beast trigger']],
  ['conflicts', ['conflict_change', 'Before changing a conflict']],
  ['damage', ['character_damage', 'Before applying character damage']],
  ['lore-sources', ['lore_import', 'Before importing lore']],
  ['scene-state', ['scene_state_change', 'Before changing scene state']],
  ['agendas', ['agenda_change', 'Before changing an agenda']],
  ['actors', ['actor_intent_change', 'Before changing actor intent']],
  ['relationship-memories', ['relationship_memory_change', 'Before changing a relationship memory']],
  ['planning-items', ['planning_item_change', 'Before changing campaign planning']],
  ['notes', ['campaign_note_change', 'Before changing a campaign note']],
  ['progression', ['character_progression', 'Before recording progression']],
  ['knowledge', ['knowledge_change', 'Before changing campaign knowledge']],
  ['turn-reviews', ['turn_review_resolution', 'Before resolving a high-risk turn']],
]);

function getMutationCheckpointPolicy(url, pathParts) {
  if (url.pathname === '/api/campaigns/import') {
    return {
      operation: 'campaign_import',
      label: 'Before importing a campaign',
      campaignId: null,
    };
  }

  if (
    pathParts[0] !== 'api'
    || pathParts[1] !== 'campaigns'
    || !pathParts[2]
    || !pathParts[3]
  ) {
    return null;
  }

  const policy = checkpointedCampaignMutations.get(pathParts[3]);
  if (!policy) return null;

  return {
    operation: policy[0],
    label: policy[1],
    campaignId: pathParts[2],
  };
}

async function checkpointBeforeMutation(policy) {
  if (!policy) return null;

  const state = policy.campaignId ? getCampaignState(policy.campaignId) : null;
  if (policy.campaignId && !state) return null;

  return createDatabaseCheckpoint({
    ...policy,
    sessionId: state?.activeSession?.id || null,
  });
}

function getIdempotencyPolicy(url, pathParts) {
  if (url.pathname === '/api/campaigns/import') {
    return { operation: 'campaign_import', campaignId: null };
  }
  if (
    pathParts[0] !== 'api'
    || pathParts[1] !== 'campaigns'
    || !pathParts[2]
    || !pathParts[3]
  ) {
    return null;
  }
  const campaignId = pathParts[2];
  if (pathParts.length === 4 && pathParts[3] === 'turn') {
    return { operation: `campaign_turn:${campaignId}`, campaignId };
  }
  if (pathParts.length === 4 && pathParts[3] === 'world-advance') {
    return { operation: `world_advance:${campaignId}`, campaignId };
  }
  if (pathParts.length === 4 && pathParts[3] === 'offscreen-apply') {
    return { operation: `offscreen_advance:${campaignId}`, campaignId };
  }
  if (pathParts.length === 4 && pathParts[3] === 'rolls') {
    return { operation: `roll_resolution:${campaignId}`, campaignId };
  }
  if (pathParts.length === 5 && pathParts[3] === 'character-sheets' && pathParts[4] === 'import') {
    return { operation: `character_sheet_import:${campaignId}`, campaignId };
  }
  if (pathParts.length === 5 && pathParts[3] === 'lore-sources' && pathParts[4] === 'import') {
    return { operation: `lore_import:${campaignId}`, campaignId };
  }
  if (
    pathParts.length === 6
    && pathParts[3] === 'turn-reviews'
    && ['approve', 'reject'].includes(pathParts[5])
  ) {
    return {
      operation: `turn_review_${pathParts[5]}:${campaignId}:${pathParts[4]}`,
      campaignId,
    };
  }
  return null;
}

function canonicalizeRequestValue(value) {
  if (Array.isArray(value)) return value.map(canonicalizeRequestValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .filter(key => key !== 'requestId')
        .sort()
        .map(key => [key, canonicalizeRequestValue(value[key])]),
    );
  }
  return value;
}

function hashIdempotentRequest(body) {
  return createHash('sha256')
    .update(JSON.stringify(canonicalizeRequestValue(body)))
    .digest('hex');
}

function replayIdempotencyResult(response, result) {
  response[IDEMPOTENCY_CONTEXT] = {
    requestId: result.requestId,
    operation: result.operation,
    campaignId: result.campaignId,
    requestHash: result.requestHash,
    replayed: true,
    settled: true,
  };
  sendJson(
    response,
    result.responseStatus || (result.state === 'failed' ? 500 : 200),
    result.response || { error: 'The original idempotent response is unavailable.' },
    { replayed: true },
  );
}

async function prepareIdempotentMutation({
  request,
  response,
  body,
  idempotencyPolicy,
  checkpointPolicy,
}) {
  const bodyRequestId = String(body.requestId || '').trim();
  const headerRequestId = String(request.headers['idempotency-key'] || '').trim();
  if (bodyRequestId && headerRequestId && bodyRequestId !== headerRequestId) {
    sendJson(response, 409, { error: 'The request id and Idempotency-Key header do not match.' });
    return false;
  }
  const requestId = headerRequestId || bodyRequestId;
  if (!requestId) {
    sendJson(response, 400, {
      error: 'This operation requires a request id so retries cannot be applied twice.',
    });
    return false;
  }

  const requestHash = hashIdempotentRequest(body);
  const requestRecord = {
    requestId,
    operation: idempotencyPolicy.operation,
    campaignId: idempotencyPolicy.campaignId,
    requestHash,
  };
  let existing;
  try {
    existing = inspectIdempotencyRequest(requestRecord);
  } catch (error) {
    sendJson(response, 400, { error: error.message || 'Invalid request id.' });
    return false;
  }
  if (existing.state === 'conflict') {
    sendJson(response, 409, { error: existing.reason, requestId });
    return false;
  }
  if (existing.state === 'pending') {
    sendJson(response, 409, {
      error: 'This request is already being processed.',
      requestId,
      status: 'in_progress',
    });
    return false;
  }
  if (existing.state === 'completed' || existing.state === 'failed') {
    replayIdempotencyResult(response, existing);
    return false;
  }

  await checkpointBeforeMutation(checkpointPolicy);
  const reservation = beginIdempotencyRequest(requestRecord);
  if (reservation.state === 'conflict') {
    sendJson(response, 409, { error: reservation.reason, requestId });
    return false;
  }
  if (reservation.state === 'pending') {
    sendJson(response, 409, {
      error: 'This request is already being processed.',
      requestId,
      status: 'in_progress',
    });
    return false;
  }
  if (reservation.state === 'completed' || reservation.state === 'failed') {
    replayIdempotencyResult(response, reservation);
    return false;
  }

  response[IDEMPOTENCY_CONTEXT] = {
    ...requestRecord,
    replayed: false,
    settled: false,
  };
  return true;
}

const geminiApiKey = process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY;
if (!process.env.GEMINI_API_KEY && process.env.VITE_GEMINI_API_KEY) {
  console.warn('Using legacy VITE_GEMINI_API_KEY. Rename it to GEMINI_API_KEY in .env.');
}

const gemini = geminiApiKey
  ? new GoogleGenAI({ apiKey: geminiApiKey })
  : null;

const IDEMPOTENCY_CONTEXT = Symbol('idempotencyContext');

function sendJson(response, statusCode, payload, { replayed = false } = {}) {
  const context = response[IDEMPOTENCY_CONTEXT];
  if (context && !context.settled) {
    context.settled = true;
    const settle = statusCode >= 400 ? failIdempotencyRequest : completeIdempotencyRequest;
    try {
      settle({
        ...context,
        responseStatus: statusCode,
        response: payload,
      });
    } catch (error) {
      console.error('Unable to settle idempotent request.', error);
    }
  }
  const headers = { 'Content-Type': 'application/json' };
  if (context) {
    headers['Idempotency-Key'] = context.requestId;
    headers['Idempotency-Replayed'] = replayed || context.replayed ? 'true' : 'false';
  }
  response.writeHead(statusCode, headers);
  response.end(JSON.stringify(payload));
}

function readRequestBody(request, maxBytes = requestLimitBytes) {
  return new Promise((resolve, reject) => {
    let body = '';
    let bytes = 0;
    let rejected = false;

    request.on('data', chunk => {
      if (rejected) return;
      bytes += Buffer.byteLength(chunk);
      if (bytes > maxBytes) {
        rejected = true;
        reject(new PayloadTooLargeError(maxBytes));
        return;
      }
      body += chunk;
    });
    request.on('end', () => {
      if (rejected) return;
      try {
        resolve(JSON.parse(body || '{}'));
      } catch {
        reject(new RequestValidationError('Request body must be valid JSON.', 'invalid_json'));
      }
    });
    request.on('error', reject);
  });
}

function validateProvider(provider) {
  if (!getDefaultModel(provider) || (provider === 'deterministic' && !deterministicProviderEnabled)) {
    throw new RequestValidationError('Unsupported provider.', 'unsupported_provider');
  }
}

function validateProviderModel(provider, model) {
  validateProvider(provider);
  const resolved = resolveProviderModel(provider, model);
  if (!resolved) throw new RequestValidationError(`Model "${model}" is not configured for ${provider}.`, 'unsupported_model');
  return resolved;
}

function getOpenAIText(response) {
  if (response.output_text) return response.output_text;

  return (response.output || [])
    .flatMap(item => item.content || [])
    .filter(item => item.type === 'output_text')
    .map(item => item.text)
    .join('');
}

function estimateTokens(text) {
  const value = String(text || '');
  if (!value) return 0;
  return Math.max(1, Math.ceil(value.length / 4));
}

function normalizeUsage(provider, usage = {}) {
  if (!usage || typeof usage !== 'object') return {};
  if (provider === 'openai') {
    return {
      inputTokens: usage.input_tokens ?? usage.prompt_tokens ?? null,
      outputTokens: usage.output_tokens ?? usage.completion_tokens ?? null,
      totalTokens: usage.total_tokens ?? null,
      cachedInputTokens: usage.input_tokens_details?.cached_tokens ?? usage.prompt_tokens_details?.cached_tokens ?? 0,
      raw: usage,
    };
  }
  return {
    inputTokens: usage.promptTokenCount ?? usage.inputTokens ?? null,
    outputTokens: usage.candidatesTokenCount ?? usage.outputTokens ?? null,
    totalTokens: usage.totalTokenCount ?? usage.totalTokens ?? null,
    cachedInputTokens: usage.cachedContentTokenCount ?? 0,
    raw: usage,
  };
}

function estimateCostUsd(provider, model, normalizedUsage, promptTokensApprox, outputTokensApprox) {
  const pricing = getModelPricing(provider, model);
  if (!pricing) return null;
  const exactInput = Number.isInteger(normalizedUsage.inputTokens) ? normalizedUsage.inputTokens : promptTokensApprox;
  const exactOutput = Number.isInteger(normalizedUsage.outputTokens) ? normalizedUsage.outputTokens : outputTokensApprox;
  const cachedInput = Math.min(Number(normalizedUsage.cachedInputTokens) || 0, exactInput);
  const uncachedInput = Math.max(0, exactInput - cachedInput);
  const cost = ((uncachedInput * pricing.input) + (cachedInput * pricing.cachedInput) + (exactOutput * pricing.output)) / 1_000_000;
  return Number(cost.toFixed(6));
}

function buildModelTelemetry({ provider, model, prompt, text, usage, purpose }) {
  const normalizedUsage = normalizeUsage(provider, usage);
  const promptChars = String(prompt || '').length;
  const outputChars = String(text || '').length;
  const promptTokensApprox = estimateTokens(prompt);
  const outputTokensApprox = estimateTokens(text);
  const inputTokens = Number.isInteger(normalizedUsage.inputTokens) ? normalizedUsage.inputTokens : null;
  const outputTokens = Number.isInteger(normalizedUsage.outputTokens) ? normalizedUsage.outputTokens : null;
  const totalTokens = Number.isInteger(normalizedUsage.totalTokens)
    ? normalizedUsage.totalTokens
    : (inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null);

  return {
    purpose,
    provider,
    model,
    promptChars,
    outputChars,
    promptTokensApprox,
    outputTokensApprox,
    totalTokensApprox: promptTokensApprox + outputTokensApprox,
    inputTokens,
    outputTokens,
    totalTokens,
    cachedInputTokens: normalizedUsage.cachedInputTokens || 0,
    estimatedCostUsd: estimateCostUsd(provider, model, normalizedUsage, promptTokensApprox, outputTokensApprox),
  };
}

function summarizeTelemetry(calls = [], extra = {}) {
  const safeCalls = calls.filter(Boolean);
  const sum = key => safeCalls.reduce((total, call) => total + (Number(call[key]) || 0), 0);
  const exactInputTokens = safeCalls.every(call => Number.isInteger(call.inputTokens)) ? sum('inputTokens') : null;
  const exactOutputTokens = safeCalls.every(call => Number.isInteger(call.outputTokens)) ? sum('outputTokens') : null;
  const exactTotalTokens = safeCalls.every(call => Number.isInteger(call.totalTokens)) ? sum('totalTokens') : null;
  const estimatedCostCalls = safeCalls.filter(call => typeof call.estimatedCostUsd === 'number');
  return {
    ...extra,
    calls: safeCalls,
    totals: {
      callCount: safeCalls.length,
      promptChars: sum('promptChars'),
      outputChars: sum('outputChars'),
      promptTokensApprox: sum('promptTokensApprox'),
      outputTokensApprox: sum('outputTokensApprox'),
      totalTokensApprox: sum('totalTokensApprox'),
      inputTokens: exactInputTokens,
      outputTokens: exactOutputTokens,
      totalTokens: exactTotalTokens,
      cachedInputTokens: sum('cachedInputTokens'),
      estimatedCostUsd: estimatedCostCalls.length ? Number(estimatedCostCalls.reduce((total, call) => total + call.estimatedCostUsd, 0).toFixed(6)) : null,
    },
  };
}

function loreTelemetry(loreContext = []) {
  const content = loreContext.map(chunk => chunk.content || '').join('\n');
  return {
    chunkCount: loreContext.length,
    promptChars: content.length,
    promptTokensApprox: estimateTokens(content),
    privateChunkCount: loreContext.filter(chunk => chunk.mayRevealToPlayer === false).length,
    playerVisibleChunkCount: loreContext.filter(chunk => chunk.mayRevealToPlayer === true).length,
  };
}

async function generateWithGemini(prompt, options = {}) {
  if (!gemini) {
    throw new ProviderError('Gemini is not configured. Add GEMINI_API_KEY to .env.', { code: 'provider_unavailable', statusCode: 503 });
  }

  const result = await gemini.models.generateContent({
    model: options.model,
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    config: { abortSignal: options.signal },
  });

  return {
    text: result.text,
    usage: result.usageMetadata || null,
  };
}

async function generateWithOpenAI(prompt, options = {}) {
  if (!process.env.OPENAI_API_KEY) {
    throw new ProviderError('OpenAI is not configured. Add OPENAI_API_KEY to .env.', { code: 'provider_unavailable', statusCode: 503 });
  }

  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: options.model,
      input: prompt,
    }),
    signal: options.signal,
  });

  const payload = await response.json();
  if (!response.ok) {
    throw new ProviderError(payload.error?.message || 'OpenAI request failed.', {
      code: 'provider_rejected',
      statusCode: response.status >= 500 ? 502 : 400,
      retryable: response.status >= 429,
    });
  }

  const text = getOpenAIText(payload);
  if (!text) {
    throw new Error('OpenAI returned no text output.');
  }

  return {
    text,
    usage: payload.usage || null,
  };
}

async function generateWithDeterministic(prompt, options = {}) {
  if (!deterministicProviderEnabled) {
    throw new Error('The deterministic provider is disabled.');
  }
  const purpose = options.purpose || 'model_call';
  const scripted = deterministicProviderState.script.shift();
  deterministicProviderState.calls.push({
    purpose,
    prompt,
    responseKind: scripted?.error ? 'error' : 'text',
  });
  if (!scripted) {
    throw new Error(`The deterministic provider script is exhausted before "${purpose}".`);
  }
  if (scripted.purpose && scripted.purpose !== purpose) {
    throw new Error(
      `The deterministic provider expected "${scripted.purpose}" but received "${purpose}".`,
    );
  }
  if (scripted.error) {
    throw new Error(String(scripted.error));
  }
  if (Number(scripted.delayMs) > 0) {
    await new Promise((resolve, reject) => {
      const finish = () => {
        options.signal?.removeEventListener('abort', cancel);
        resolve();
      };
      const timer = setTimeout(finish, Number(scripted.delayMs));
      const cancel = () => {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', cancel);
        reject(options.signal?.reason || new TurnCancelledError());
      };
      if (options.signal?.aborted) cancel();
      else options.signal?.addEventListener('abort', cancel, { once: true });
    });
  }
  const text = typeof scripted.text === 'string'
    ? scripted.text
    : JSON.stringify(typeof scripted.response === 'function' ? scripted.response() : scripted.response);
  if (!text) {
    throw new Error(`The deterministic provider has no response for "${purpose}".`);
  }
  return {
    text,
    usage: scripted.usage || {
      inputTokens: estimateTokens(prompt),
      outputTokens: estimateTokens(text),
    },
  };
}

async function generateText(provider, prompt, options = {}) {
  const model = validateProviderModel(provider, options.model);
  const requestController = new AbortController();
  let timedOut = false;
  const cancelFromParent = () => requestController.abort(options.signal?.reason || new TurnCancelledError());
  if (options.signal?.aborted) cancelFromParent();
  else options.signal?.addEventListener('abort', cancelFromParent, { once: true });
  const timeout = setTimeout(() => {
    timedOut = true;
    requestController.abort(new ProviderTimeoutError(providerTimeoutMs));
  }, providerTimeoutMs);
  timeout.unref?.();

  let generated;
  try {
    const providerOptions = { ...options, model, signal: requestController.signal };
    generated = await (provider === 'openai'
      ? generateWithOpenAI(prompt, providerOptions)
      : provider === 'gemini'
        ? generateWithGemini(prompt, providerOptions)
        : generateWithDeterministic(prompt, providerOptions));
  } catch (error) {
    if (timedOut) throw new ProviderTimeoutError(providerTimeoutMs);
    if (options.signal?.aborted || requestController.signal.aborted) throw new TurnCancelledError();
    if (error instanceof ProviderError) throw error;
    throw new ProviderError(error?.message || `${provider} request failed.`);
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', cancelFromParent);
  }
  if (Array.isArray(options.telemetryCalls)) {
    options.telemetryCalls.push(buildModelTelemetry({
      provider,
      model,
      prompt,
      text: generated.text,
      usage: generated.usage,
      purpose: options.purpose || 'model_call',
    }));
  }
  return generated.text;
}

function buildSummaryPrompt(playerMessage, storytellerReply) {
  return `Summarize the following exchange between a Player and a Storyteller for memory purposes:\n\nPlayer: ${playerMessage}\n\nStoryteller: ${storytellerReply}\n\nBe concise, evocative, and keep proper nouns.`;
}

function buildConversationSummary(previousSummary, sceneIndex, summaryText) {
  return `${previousSummary || ''}\n[Scene ${sceneIndex}] ${summaryText.trim()}`.trim();
}

function truncateText(value, maxLength = 1200) {
  const text = String(value || '').trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1).trim()}…`;
}

function slugForFileName(value, fallback = 'chronicle') {
  const slug = String(value || '')
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
  return slug || fallback;
}

function stripMarkdownFence(text) {
  const value = String(text || '').trim();
  const fenced = value.match(/^```(?:markdown|md)?\s*([\s\S]*?)\s*```$/i);
  return (fenced ? fenced[1] : value).trim();
}

function formatJournalEntryForReport(entry) {
  const kind = String(entry.kind || 'entry').replace(/_/g, ' ');
  const time = entry.createdAt || entry.occurredAt || 'unknown time';
  const title = entry.title ? ` — ${entry.title}` : '';
  const summary = truncateText(entry.displaySummary || entry.summary, entry.kind === 'message' ? 900 : 550);
  const accepted = Number(entry.payload?.acceptedCount || 0);
  const rejected = Number(entry.payload?.rejectedCount || 0);
  const updateNote = accepted || rejected ? ` Accepted updates: ${accepted}. Rejected updates: ${rejected}.` : '';
  const curationLabels = [
    entry.curation?.important ? 'IMPORTANT' : '',
    entry.curation?.pinned ? 'PINNED HOOK' : '',
    entry.curation?.correction ? 'GM CORRECTED' : '',
  ].filter(Boolean).join(', ');
  const labelText = curationLabels ? ` (${curationLabels})` : '';
  const noteText = entry.curation?.note ? ` GM note: ${truncateText(entry.curation.note, 400)}` : '';
  return `- [${time}] ${kind}${title}${labelText}: ${summary}${updateNote}${noteText}`;
}

function reportAllowsJournalEntry(entry, includeGmNotes) {
  if (entry.curation?.excluded) return false;
  if (includeGmNotes) return true;
  if (entry.curation?.hidden) return false;
  const hiddenKinds = new Set([
    'action_record',
    'gm_scene_state_override',
    'gm_known_fact_override',
    'known_fact_updated',
    'known_fact_created',
  ]);
  if (hiddenKinds.has(entry.kind)) return false;
  if (entry.payload?.visibility === 'gm' || entry.payload?.visibility === 'private') return false;
  return true;
}

function buildAfterActionReportPrompt(journal, options = {}) {
  const includeGmNotes = options.includeGmNotes === true;
  const includeMechanics = options.includeMechanics === true;
  const timeline = (journal.timeline || [])
    .filter(entry => reportAllowsJournalEntry(entry, includeGmNotes))
    .slice(-140)
    .map(formatJournalEntryForReport)
    .join('\n');
  const highlights = (journal.highlights || [])
    .filter(entry => reportAllowsJournalEntry(entry, includeGmNotes))
    .slice(-40)
    .map(formatJournalEntryForReport)
    .join('\n');

  return `You are writing a chronicle journal entry for a Vampire: The Masquerade chronicle.

Write a polished, condensed narrative retelling of the session as readable chronicle prose, not a technical log or formal report.

Style goals:
- It should read like a saved story journal: a condensed version of what happened, written with scene flow and atmosphere.
- Keep events in chronological order, but connect them with cause, consequence, mood, and character intention rather than report-style signposting.
- Fold rolls and mechanics into the narrative only when they mattered dramatically.
- In the main report, describe mechanical outcomes fictionally. Avoid numeric resource changes such as "Hunger 2 to 1" or raw dice results unless the number is absolutely necessary to understand the consequence.
- If the mechanics appendix is enabled, put explicit numbers, dice outcomes, Hunger/Stains/Humanity changes, Rouse results, and agenda/clock pressure there instead of in the main prose.
- Use evocative but concise prose. Avoid overblown purple prose.
- Preserve proper nouns and established character names.
- Do not invent major events, secrets, motives, or outcomes not supported by the journal.
- If something is unresolved, frame it as an open hook rather than resolving it.
- Avoid formal recap phrases such as "the session opened", "the session began", "by the end of the scene", "by the end of the session", "the scene concluded", "the session closed", "in this session", or "during the session".
- Do not refer to the events as a session, scene, recap, report, or log in the main prose. Treat them as events that happened in the fiction.
- Prefer direct narrative transitions such as "Later", "Outside", "Inside the haven", "When the truth came out", or "The night narrowed around..." instead of report scaffolding.
- Player-facing mode is spoiler-safe: do not reveal GM-only hidden participants, unrevealed secrets, or rejected model proposals.
${includeGmNotes ? '- GM dossier mode is enabled: include a separate GM Notes section for hidden/private consequences, rejected updates, and agenda pressure if present.' : '- GM dossier mode is disabled: keep the report player-facing and spoiler-safe.'}
${includeMechanics ? '- Include a short Mechanical Appendix at the end for important Hunger, Stains, Humanity, Rouse, feeding, roll, agenda, and clock changes. In that appendix, be explicit and factual with exact numbers when the journal provides them, such as "Hunger 2 -> 1", "Hunger 1 -> 0", "Stains +1", or "agenda pressure 3/6".' : '- Do not include a mechanical appendix unless a consequence cannot be understood without it.'}

Output Markdown only, with this structure:
# ${journal.campaign.name}: ${journal.session.title}

## Chronicle Journal
Narrative prose in several short paragraphs. Do not start with "The session..." or "The scene..."; begin inside the fiction.

## Lingering Consequences
Bulleted list of durable consequences, discoveries, relationship shifts, dangers, and changed circumstances that matter going forward. Keep this mostly fiction-facing; save explicit resource numbers for the Mechanical Appendix when present.

## Unanswered Questions
Bulleted list of open questions or threats to remember next session.

${includeGmNotes ? '## GM Notes\nSpoiler/private material, clearly separated.\n' : ''}
${includeMechanics ? '## Mechanical Appendix\nShort bullet list of important mechanical outcomes.\n' : ''}

Campaign: ${journal.campaign.name}
Session: ${journal.session.title}
Session started: ${journal.session.startedAt || 'unknown'}
Session ended: ${journal.session.endedAt || 'active session'}

Recent highlights:
${highlights || '- No highlights recorded.'}

Ordered session journal:
${timeline || '- No timeline entries recorded.'}
`;
}

function buildPreviouslyOnPrompt(journal, options = {}) {
  const includeGmNotes = options.includeGmNotes === true;
  const timeline = (journal.timeline || [])
    .filter(entry => reportAllowsJournalEntry(entry, includeGmNotes))
    .slice(-90)
    .map(formatJournalEntryForReport)
    .join('\n');
  const highlights = (journal.highlights || [])
    .filter(entry => reportAllowsJournalEntry(entry, includeGmNotes))
    .slice(-30)
    .map(formatJournalEntryForReport)
    .join('\n');

  return `You are writing a "Previously On" recap for the start of the next Vampire: The Masquerade session.

Write a concise, atmospheric recap that helps the player remember what happened and what matters next.

Rules:
- Output Markdown only.
- Keep it short: 3-5 compact paragraphs plus a short "Tonight's Pressure" bullet list.
- It should sound like the opening recap of a dark serial drama, not a rules log.
- Mention only details that are useful for resuming play.
- Do not include raw dice results or numeric mechanics unless the number is essential.
- Preserve proper nouns and immediate unresolved dangers.
- Do not invent new events or resolve open hooks.
${includeGmNotes ? '- GM notes are enabled: you may include a short separate "GM Reminder" section for hidden/private pressure.' : '- Keep this player-facing and spoiler-safe; do not reveal hidden/private GM material.'}

Structure:
# Previously On: ${journal.campaign.name}

Narrative recap paragraphs.

## Tonight's Pressure
- Immediate crisis, unresolved hook, or decision point.

${includeGmNotes ? '## GM Reminder\n- Hidden/private continuation notes.\n' : ''}

Campaign: ${journal.campaign.name}
Previous session: ${journal.session.title}

Recent highlights:
${highlights || '- No highlights recorded.'}

Ordered session journal:
${timeline || '- No timeline entries recorded.'}
`;
}

function timestampMs(value) {
  const ms = Date.parse(value || '');
  return Number.isFinite(ms) ? ms : 0;
}

function sortByCreatedAt(items) {
  return [...(items || [])].sort((a, b) => timestampMs(a.createdAt) - timestampMs(b.createdAt));
}

function latestFactsBySubjectPredicate(facts) {
  const latest = new Map();
  for (const fact of sortByCreatedAt(facts)) {
    const subject = fact.subject || 'Unknown';
    const predicate = fact.predicate || 'fact';
    latest.set(`${subject.toLowerCase()}::${predicate.toLowerCase()}`, {
      subject,
      predicate,
      content: fact.content,
      visibility: fact.visibility,
      status: fact.status,
      staleReason: fact.staleReason,
      effectiveFrom: fact.effectiveFrom,
      effectiveUntil: fact.effectiveUntil,
      createdAt: fact.createdAt,
    });
  }
  return Array.from(latest.values())
    .sort((a, b) => timestampMs(b.createdAt) - timestampMs(a.createdAt))
    .slice(0, 40);
}

function latestConditionFactsBySubject(facts) {
  const conditionPredicates = new Set(['state', 'status', 'condition', 'appearance', 'position', 'location', 'memory']);
  const latest = new Map();
  for (const fact of sortByCreatedAt(facts)) {
    const predicate = String(fact.predicate || '').toLowerCase();
    if (!conditionPredicates.has(predicate)) continue;
    const subject = fact.subject || 'Unknown';
    latest.set(subject.toLowerCase(), {
      subject,
      predicate: fact.predicate,
      content: fact.content,
      visibility: fact.visibility,
      status: fact.status,
      staleReason: fact.staleReason,
      effectiveFrom: fact.effectiveFrom,
      effectiveUntil: fact.effectiveUntil,
      createdAt: fact.createdAt,
    });
  }
  return Array.from(latest.values())
    .sort((a, b) => timestampMs(b.createdAt) - timestampMs(a.createdAt))
    .slice(0, 24);
}

function genericSubjectWarnings(facts) {
  const grouped = new Map();
  for (const fact of facts || []) {
    const subject = fact.subject || '';
    if (!/(student|victim|vessel|guard|security|staff|bystander|stranger|woman|man|patron|mortal)/i.test(subject)) continue;
    const entries = grouped.get(subject.toLowerCase()) || { subject, contents: [], firstAt: fact.createdAt, lastAt: fact.createdAt };
    entries.contents.push(String(fact.content || '').toLowerCase());
    if (timestampMs(fact.createdAt) < timestampMs(entries.firstAt)) entries.firstAt = fact.createdAt;
    if (timestampMs(fact.createdAt) > timestampMs(entries.lastAt)) entries.lastAt = fact.createdAt;
    grouped.set(subject.toLowerCase(), entries);
  }
  const warnings = [];
  for (const entry of grouped.values()) {
    const text = entry.contents.join(' ');
    const mentionsAlive = /\balive\b|dazed|euphoric|exhausted|tired|confused|memory/.test(text);
    const mentionsDead = /\bcorpse\b|\bdead\b|\bdying\b|death|disintegrat|ashes|killed/.test(text);
    if (mentionsAlive && mentionsDead) {
      warnings.push({
        subject: entry.subject,
        warning: 'This generic label has incompatible historical states. Treat older entries as history and prefer the latest condition; avoid blending separate victims into one current clue.',
        firstAt: entry.firstAt,
        lastAt: entry.lastAt,
      });
    }
  }
  return warnings.slice(0, 12);
}

function compactWorldForSessionPrep(state, options = {}) {
  const world = state.world || {};
  const focus = Array.isArray(options.focus) ? options.focus.map(item => String(item || '').trim()).filter(Boolean).slice(0, 12) : [];
  const sortedFacts = sortByCreatedAt(world.facts || []);
  const recentFacts = sortedFacts.slice(-40);
  const factContradictions = (world.factContradictions || []).slice(0, 20);
  const sortedKnowledge = sortByCreatedAt(world.knowledge || []);
  const recentKnowledge = sortedKnowledge.slice(-40);
  const planningItems = (world.planningItems || [])
    .filter(item => !['archived', 'resolved', 'skipped'].includes(item.status))
    .slice(0, 36)
    .map(item => ({
      id: item.id,
      parentId: item.parentId,
      kind: item.kind,
      title: item.title,
      summary: item.summary,
      status: item.status,
      importance: item.importance,
      requiredness: item.requiredness,
      visibility: item.visibility,
      tone: item.tone,
      dramaticQuestion: item.dramaticQuestion,
      tags: item.tags,
      linkedEntities: item.linkedEntities,
      clues: item.clues,
      hooks: item.hooks,
      secrets: item.secrets,
      notes: item.notes,
    }));
  return {
    campaign: {
      name: state.campaign?.name,
      gamePackageId: state.campaign?.gamePackageId,
    },
    activeSession: state.activeSession ? {
      title: state.activeSession.title,
      sequenceNumber: state.activeSession.sequenceNumber,
    } : null,
    currentCharacterResources: (world.actors || [])
      .filter(actor => actor.resources)
      .slice(0, 16)
      .map(actor => ({
        name: actor.name,
        type: actor.type,
        status: actor.status,
        hunger: actor.resources.hunger,
        superficialHealth: actor.resources.superficialHealth,
        aggravatedHealth: actor.resources.aggravatedHealth,
        superficialWillpower: actor.resources.superficialWillpower,
        aggravatedWillpower: actor.resources.aggravatedWillpower,
        updatedAt: actor.resources.updatedAt,
      })),
    focus,
    desiredTone: truncateText(options.tone || '', 300),
    desiredLength: ['brief', 'standard', 'deep'].includes(options.length) ? options.length : 'standard',
    currentScene: world.sceneState ? {
      location: world.sceneState.location,
      summary: world.sceneState.summary,
      recentBeats: (world.sceneState.recentBeats || []).slice(-6),
      visibleThreats: (world.sceneState.visibleThreats || []).slice(0, 8),
      openQuestions: (world.sceneState.openQuestions || []).slice(0, 8),
      participants: (world.sceneState.participants || []).slice(0, 12).map(participant => ({
        name: participant.name,
        zone: participant.zone,
        position: participant.position,
        activity: participant.activity,
        visibility: participant.visibility,
      })),
    } : null,
    agendas: (world.agendas || []).filter(agenda => agenda.status === 'active').slice(0, 12),
    clocks: (world.clocks || []).slice(0, 8),
    planningItems,
    relationshipMemories: (world.relationshipMemories || []).slice(0, 24).map(memory => ({
      source: memory.source,
      target: memory.target,
      currentFeeling: memory.currentFeeling,
      reason: memory.reason,
      scores: memory.scores,
      boundaries: memory.boundaries,
      debts: memory.debts,
      promises: memory.promises,
      leverage: memory.leverage,
      visibility: memory.visibility,
    })),
    currentFactSummary: {
      latestFactsBySubjectPredicate: latestFactsBySubjectPredicate(sortedFacts),
      latestConditionBySubject: latestConditionFactsBySubject(sortedFacts),
      ambiguousGenericSubjects: genericSubjectWarnings(sortedFacts),
    },
    factContradictions: factContradictions.map(contradiction => ({
      subject: contradiction.subject,
      predicate: contradiction.predicate,
      severity: contradiction.severity,
      reason: contradiction.reason,
      overlapFrom: contradiction.overlapFrom,
      overlapUntil: contradiction.overlapUntil,
      facts: (contradiction.facts || []).map(fact => ({
        id: fact.id,
        content: fact.content,
        status: fact.status,
        visibility: fact.visibility,
      })),
    })),
    facts: recentFacts.map(fact => ({
      subject: fact.subject,
      predicate: fact.predicate,
      content: fact.content,
      visibility: fact.visibility,
      status: fact.status,
      staleReason: fact.staleReason,
      effectiveFrom: fact.effectiveFrom,
      effectiveUntil: fact.effectiveUntil,
      createdAt: fact.createdAt,
    })),
    knowledge: recentKnowledge.map(item => ({
      entity: item.entity,
      subject: item.subject,
      predicate: item.predicate,
      content: item.content,
      confidence: item.confidence,
      visibility: item.visibility,
      factVisibility: item.factVisibility,
      createdAt: item.createdAt,
    })),
    consequenceTrail: (world.consequenceTrail || []).slice(0, 24).map(entry => ({
      category: entry.category,
      title: entry.title,
      summary: entry.summary,
      explanation: entry.explanation,
      relatedEntities: entry.relatedEntities,
      createdAt: entry.createdAt,
    })),
    latestWorldAdvance: world.latestWorldAdvance || null,
  };
}

function buildSessionPrepPrompt(prepPacket) {
  const lengthInstruction = prepPacket.desiredLength === 'brief'
    ? 'Keep it compact: about 1 page of Markdown.'
    : prepPacket.desiredLength === 'deep'
      ? 'Be thorough but still practical: about 2-3 pages of Markdown.'
      : 'Use a practical middle length: about 1-2 pages of Markdown.';
  return `You are helping a GM prepare the next session of a tabletop chronicle.

Write a useful session-prep brief from the current living world state and GM planning material.

Rules:
- Output Markdown only.
- This is GM-facing prep, not player-facing narration.
- Do not mutate state, declare that events happen, or force planned scenes into play.
- Planned material is available, not mandatory. Preserve player freedom.
- Required material can be highlighted, but should still include flexible ways it might enter play.
- Floating clues should be explicitly framed as movable clues that can surface through different routes.
- Keep secrets and GM-only facts clearly labeled as GM-only.
- Do not invent major facts, NPC motives, or lore beyond the provided packet. You may suggest possibilities, but label them as optional suggestions.
- Treat currentCharacterResources, currentScene, active agendas, clocks, latest world advancement, and currentFactSummary as the highest-priority current truth.
- Within currentFactSummary, status "current" is active truth. Status "stale" is uncertain or outdated context and must be presented as something to verify, not as settled current truth.
- Treat factContradictions as unresolved GM attention items. Call out relevant ambiguity instead of choosing or blending conflicting versions.
- The flat facts and knowledge lists are historical context. If they conflict with currentFactSummary or live character resources, treat the older entry as history, not tonight's active state.
- If currentFactSummary.ambiguousGenericSubjects warns that a generic label has incompatible states, do not blend those states into one current clue. Prefer the latest condition and, when useful, call out the ambiguity generically for the GM.
- Do not describe an ongoing active effect such as Blush of Life unless the current scene or a live state explicitly says it is still active. Older facts saying someone used or was currently using a power should be phrased as past-session history.
- Prioritize actionable prep over beautiful prose.
- Preserve proper nouns and established character names.
- ${lengthInstruction}

Use this structure:
# Tonight's Prep: ${prepPacket.campaign?.name || 'Chronicle'}

## Immediate Situation
Where play is likely to resume, what pressure is present, and what decisions are near.

## Tonight's Pressure
- 3-7 bullets of active threats, social tensions, agendas, clocks, relationship stress, and unresolved hooks.

## Prepared Material to Consider
Group useful planning items by arc/scene/mystery/clue/secret/faction plan. Mark each as required, optional, or floating. Include flexible entry routes.

## NPC and Relationship Notes
How important NPCs may behave based on relationship memory, intent, debts, suspicion, or boundaries.

## Clues, Secrets, and Revelations
Separate player-available clues from GM-only secrets. Include possible discovery routes.

## Flexible Scene Seeds
Short scene seeds the GM can use or ignore depending on player direction.

## Do Not Force
Bullets reminding the GM which prep should remain optional, delayed, transformed, or skipped if the player goes elsewhere.

${prepPacket.desiredTone ? `Desired tone from GM: ${prepPacket.desiredTone}` : 'Desired tone from GM: use the current chronicle tone.'}

Prep packet:
${JSON.stringify(prepPacket, null, 2)}
`;
}

function validateDirectorForPlayerIntent(gameSystem, director, { playerMessage, world }) {
  return gameSystem.semantic.validateDirectorForPlayerIntent(director, { playerMessage, world });
}

function validateDirectorForPostRollIntent(gameSystem, director, { pendingRoll, rollResult }) {
  return gameSystem.semantic.validateDirectorForPostRollIntent(director, { pendingRoll, rollResult });
}

function fallbackRollForSemanticIntent(gameSystem, intent) {
  return gameSystem.semantic.fallbackRollForSemanticIntent(intent);
}

function sanitizeDirectorForSemanticError(gameSystem, director, semanticError) {
  return gameSystem.semantic.sanitizeDirectorForSemanticError(director, semanticError);
}

function fallbackRollForPlayerIntent(gameSystem, playerMessage, world = {}) {
  return gameSystem.semantic.fallbackRollForPlayerIntent(playerMessage, world);
}

function forceFailedDrainingOutcome(gameSystem, director, semanticContext) {
  return gameSystem.semantic.forceFailedDrainingOutcome(director, semanticContext);
}

function detectCoreRouseMechanic(gameSystem, world, playerMessage) {
  return gameSystem?.semantic?.detectCoreRouseMechanic?.(playerMessage, world) || null;
}

function prepareDirectorRollRequest(campaignId, gameSystem, director, semanticContext) {
  const proposals = [{ type: 'roll_request', ...director.rollRequest }];
  let validation = prepareWorldUpdates(campaignId, proposals);
  if (validation.accepted.length) return { director, validation };

  const fallbackDirector = fallbackRollForPlayerIntent(
    gameSystem,
    semanticContext.playerMessage,
    semanticContext.world,
  );
  if (!fallbackDirector) return { director, validation };

  const fallbackValidation = prepareWorldUpdates(campaignId, [{ type: 'roll_request', ...fallbackDirector.rollRequest }]);
  return {
    director: fallbackValidation.accepted.length ? fallbackDirector : director,
    validation: fallbackValidation.accepted.length ? fallbackValidation : validation,
    originalRejection: validation.rejected?.[0]?.reason,
  };
}

function normalizeActivationText(gameSystem, value) {
  return gameSystem.sheet.normalizeActivationName(value);
}

function containsActivationName(gameSystem, text, name) {
  const normalizedText = ` ${normalizeActivationText(gameSystem, text)} `;
  const normalizedName = normalizeActivationText(gameSystem, name);
  if (!normalizedName) return false;
  if (normalizedName.length <= 4) {
    return new RegExp(`\\b(use|activate|invoke|rouse|cast|perform)\\s+(the\\s+)?${normalizedName}\\b`).test(normalizedText);
  }
  return normalizedText.includes(` ${normalizedName} `);
}

function activationActorMentionScore(gameSystem, text, actor) {
  const normalizedText = ` ${normalizeActivationText(gameSystem, text)} `;
  const actorName = normalizeActivationText(gameSystem, actor?.name);
  if (actorName && normalizedText.includes(` ${actorName} `)) return 2;
  const aliases = Array.isArray(actor?.metadata?.aliases) ? actor.metadata.aliases : [];
  return aliases.some(alias => normalizedText.includes(` ${normalizeActivationText(gameSystem, alias)} `)) ? 1 : 0;
}

function findSheetActivation(gameSystem, world, playerMessage) {
  const candidates = [];
  for (const actor of world?.actors || []) {
    const sheet = actor?.sheetSummary;
    if (!sheet) continue;
    const actorMentionScore = activationActorMentionScore(gameSystem, playerMessage, actor);
    const activations = [
      ...(sheet.powers || []),
      ...(sheet.rituals || []),
    ];
    for (const item of activations) {
      if (item?.name && containsActivationName(gameSystem, playerMessage, item.name)) {
        const activation = gameSystem.sheet.findActivationInSummary(actor, item.name, item.activationKind || '');
        if (!activation) continue;
        candidates.push({
          ...activation,
          actorName: actor.name,
          actorType: actor.type,
          actorMentionScore,
          playerCharacter: actor.type === 'player-character',
        });
      }
    }
  }
  if (!candidates.length) return null;
  const chosen = candidates.sort((a, b) => (
    b.actorMentionScore - a.actorMentionScore
    || Number(b.playerCharacter) - Number(a.playerCharacter)
    || String(b.name).length - String(a.name).length
  ))[0];
  return {
    actor: chosen.actorName,
    actorType: chosen.actorType,
    name: chosen.name,
    kind: chosen.kind,
    discipline: chosen.discipline || '',
    level: Number.isInteger(chosen.level) ? chosen.level : null,
    dicePool: typeof chosen.dicePool === 'string' ? chosen.dicePool.trim() : '',
    rouseChecks: chosen.rouseChecks,
    rouseResolved: 0,
    summary: chosen.summary || '',
    requiredTime: chosen.requiredTime || '',
  };
}

function playerWakesForNight(gameSystem, world, playerMessage) {
  if (gameSystem?.id !== 'vampire-the-masquerade-5th') return null;
  const text = String(playerMessage || '').toLowerCase().replace(/[^a-z0-9'\s]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const wakeIntent = /\b(i|we|my character|the coterie)\s+(wake|wakes|wake up|wakes up|awaken|awakens|rise|rises)\b/.test(text)
    || /\b(begin|start|open)\s+(a\s+)?(new\s+)?(night|evening)\b/.test(text)
    || /\bwaking\s+(for|at)\s+(the\s+)?(night|evening)\b/.test(text)
    || /\bwakes?\s+for\s+(the\s+)?(night|evening)\b/.test(text);
  const nightContext = /\b(night|evening|sunset|sundown|haven|day sleep|daysleep|new night|new evening)\b/.test(text);
  const pastOnly = /\b(after|since|once|already|had)\s+(i|we|my character)?\s*(wake|woke|awoke|awakened|rose)\b/.test(text);
  if (!wakeIntent || pastOnly) return null;
  if (!nightContext && !/\b(begin|start|open)\s+(a\s+)?(new\s+)?(night|evening)\b/.test(text)) return null;

  const actors = Array.isArray(world?.actors) ? world.actors : [];
  const playerCharacters = actors.filter(actor => actor?.type === 'player-character');
  const mentioned = playerCharacters.find(actor => {
    const name = normalizeActivationText(gameSystem, actor?.name);
    return name && text.includes(name);
  });
  const actor = mentioned || playerCharacters[0] || { name: 'Player Character' };
  return {
    actor: actor.name,
    label: 'Wake for the night',
    reason: 'Vampire: The Masquerade requires a Rouse check when a vampire awakens for the night.',
  };
}

function coreRouseMechanicNarration(coreRouse) {
  if (coreRouse?.label === 'Blush of Life') {
    return `${coreRouse.actor} stirs the Blood to wear the mask of life. Roll one Rouse check before Blush of Life takes effect; Hunger may rise on a failed Rouse check.`;
  }
  if (coreRouse?.label === 'Blood Surge') {
    return `${coreRouse.actor} calls on the Blood for a brief surge of power. Roll one Rouse check before Blood Surge takes effect; Hunger may rise on a failed Rouse check.`;
  }
  return `${coreRouse?.actor || 'The vampire'} calls on the Blood. Roll one Rouse check before the effect resolves; Hunger may rise on a failed Rouse check.`;
}

function activationRouseNarration(gameSystem, activation) {
  return gameSystem.sheet.activationRouseNarration(activation);
}

function prepareActivationRoll(campaignId, activation) {
  if (!activation?.dicePool) return null;
  const validation = prepareWorldUpdates(campaignId, [{
    type: 'roll_request',
    actor: activation.actor || 'Player Character',
    label: activation.name,
    poolDescription: activation.dicePool,
    totalDice: 1,
    difficulty: null,
  }]);
  return validation.accepted[0] || null;
}

function activationRollNarration(gameSystem, activation, rouseResult = null) {
  return gameSystem.sheet.activationRollNarration(activation, rouseResult);
}

function activationResolutionContext(gameSystem, activation, rouseResult = null) {
  return gameSystem.sheet.activationResolutionContext(activation, rouseResult);
}

function parseActivationJson(value) {
  try {
    const parsed = JSON.parse(value || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function activationRollResolutionContext(activation, rollResult) {
  if (!activation?.name) return rollResult;
  return {
    ...rollResult,
    kind: 'sheet_activation_roll',
    activation,
    rollResult,
    instruction: `${activation.name} has already had its sheet-listed physical dice pool rolled. Resolve the power's effect from this result now; do not request ${activation.name} again unless the player attempts a separate new use.`,
  };
}

function pendingTurnPlayerMessage(state, pendingRoll, fallback) {
  const original = (state?.messages || []).find(message => message.id === pendingRoll?.player_message_id);
  return original?.content || fallback;
}

async function repairDirectorForPlayerIntent(provider, gameSystem, directorPrompt, director, semanticContext, options = {}) {
  const semanticError = validateDirectorForPlayerIntent(gameSystem, director, semanticContext);
  if (!semanticError) return director;
  const repairPrompt = buildDirectorRepairPrompt(directorPrompt, JSON.stringify(director), semanticError.message);
  try {
    const repairedRaw = await generateText(provider, repairPrompt, {
      telemetryCalls: options.telemetryCalls,
      purpose: 'director_semantic_repair',
      signal: options.signal,
      model: options.model,
    });
    const repaired = parseDirectorResponse(repairedRaw);
    const repairedError = validateDirectorForPlayerIntent(gameSystem, repaired, semanticContext);
    if (repairedError) return sanitizeDirectorForSemanticError(gameSystem, repaired, repairedError)
      || fallbackRollForSemanticIntent(gameSystem, repairedError)
      || fallbackRollForSemanticIntent(gameSystem, semanticError)
      || sanitizeDirectorForSemanticError(gameSystem, director, semanticError)
      || director;
    return repaired;
  } catch (error) {
    rethrowIfInterrupted(error);
    return fallbackRollForSemanticIntent(gameSystem, semanticError)
      || sanitizeDirectorForSemanticError(gameSystem, director, semanticError)
      || director;
  }
}

async function repairDirectorForPostRollIntent(provider, gameSystem, directorPrompt, director, semanticContext, options = {}) {
  const semanticError = validateDirectorForPostRollIntent(gameSystem, director, semanticContext);
  if (!semanticError) return director;
  const repairPrompt = buildDirectorRepairPrompt(directorPrompt, JSON.stringify(director), semanticError.message);
  const forceableKinds = new Set(['failed_draining_roll', 'draining_severity']);
  try {
    const repairedRaw = await generateText(provider, repairPrompt, {
      telemetryCalls: options.telemetryCalls,
      purpose: 'director_post_roll_semantic_repair',
      signal: options.signal,
      model: options.model,
    });
    const repaired = parseDirectorResponse(repairedRaw, { allowRollRequest: false });
    const repairedError = validateDirectorForPostRollIntent(gameSystem, repaired, semanticContext);
    if (repairedError) {
      return forceableKinds.has(repairedError.kind)
        ? forceFailedDrainingOutcome(gameSystem, repaired, semanticContext)
        : director;
    }
    return repaired;
  } catch (error) {
    rethrowIfInterrupted(error);
    return forceableKinds.has(semanticError.kind)
      ? forceFailedDrainingOutcome(gameSystem, director, semanticContext)
      : director;
  }
}

async function enforcePlayerFacingNarration({
  provider,
  gameSystem,
  directorPrompt,
  director,
  playerMessage,
  world,
  loreContext = [],
  semanticContext = null,
  postRollSemanticContext = null,
  telemetryCalls = [],
  allowRollRequest = true,
  signal = null,
  model = null,
}) {
  const initialValidation = validatePlayerFacingNarration({
    director,
    playerMessage,
    world,
    loreContext,
  });
  if (initialValidation.valid) {
    return {
      director,
      report: narrationValidationReport({
        status: 'passed',
        initialValidation,
        finalValidation: initialValidation,
      }),
    };
  }

  const repairPrompt = buildDirectorRepairPrompt(
    directorPrompt,
    JSON.stringify(director),
    narrationGuardRepairReason(initialValidation),
  );
  try {
    const repairedRaw = await generateText(provider, repairPrompt, {
      telemetryCalls,
      purpose: 'director_narration_guard_repair',
      signal,
      model,
    });
    const repaired = parseDirectorResponse(repairedRaw, { allowRollRequest });
    const sameKind = repaired.kind === director.kind;
    const semanticError = postRollSemanticContext
      ? validateDirectorForPostRollIntent(gameSystem, repaired, postRollSemanticContext)
      : semanticContext
        ? validateDirectorForPlayerIntent(gameSystem, repaired, semanticContext)
        : null;
    const finalValidation = validatePlayerFacingNarration({
      director: repaired,
      playerMessage,
      world,
      loreContext,
    });
    if (sameKind && !semanticError && finalValidation.valid) {
      return {
        director: repaired,
        report: narrationValidationReport({
          status: 'repaired',
          repairAttempted: true,
          initialValidation,
          finalValidation,
        }),
      };
    }
  } catch (error) {
    rethrowIfInterrupted(error);
    // A failed repair is handled by the player-safe fallback below.
  }

  const fallback = safeDirectorFallback(director);
  const finalValidation = validatePlayerFacingNarration({
    director: fallback,
    playerMessage,
    world,
    loreContext,
  });
  return {
    director: fallback,
    report: narrationValidationReport({
      status: 'blocked',
      repairAttempted: true,
      initialValidation,
      finalValidation,
    }),
  };
}

function prepareRollInput(body, pendingRoll) {
  if (!pendingRoll) return body;

  if (!Array.isArray(body.normalDice) || !Array.isArray(body.hungerDice)) {
    throw new Error('Enter normal dice and Hunger dice separately for this requested roll.');
  }
  if (body.normalDice.length !== pendingRoll.normal_dice) {
    throw new Error(`This roll requires ${pendingRoll.normal_dice} normal dice. Enter only non-Hunger dice in the normal dice box.`);
  }
  if (body.hungerDice.length !== pendingRoll.hunger_dice) {
    throw new Error(`This roll requires ${pendingRoll.hunger_dice} Hunger dice. Enter Hunger dice separately in the Hunger dice box.`);
  }

  return {
    ...body,
    difficulty: pendingRoll.difficulty ?? body.difficulty ?? null,
  };
}

async function generateDirectorResponse(provider, directorPrompt, options = {}) {
  const raw = await generateText(provider, directorPrompt, {
    telemetryCalls: options.telemetryCalls,
    purpose: options.purpose || 'director',
    signal: options.signal,
    model: options.model,
  });
  try {
    return parseDirectorResponse(raw, options);
  } catch (error) {
    const repairPrompt = buildDirectorRepairPrompt(directorPrompt, raw, error.message);
    const repairedRaw = await generateText(provider, repairPrompt, {
      telemetryCalls: options.telemetryCalls,
      purpose: 'director_repair',
      signal: options.signal,
      model: options.model,
    });
    try {
      return parseDirectorResponse(repairedRaw, options);
    } catch (repairError) {
      const secondRepairPrompt = buildDirectorRepairPrompt(directorPrompt, repairedRaw, repairError.message);
      const secondRepairedRaw = await generateText(provider, secondRepairPrompt, {
        telemetryCalls: options.telemetryCalls,
        purpose: 'director_repair_retry',
        signal: options.signal,
        model: options.model,
      });
      try {
        return parseDirectorResponse(secondRepairedRaw, options);
      } catch {
        return {
          kind: 'resolved_turn',
          narration: 'The mechanical result is recorded, but the Storyteller response came back malformed. Continue from the resolved roll result and restate the immediate fictional follow-up.',
          memoryDelta: 'A mechanical result resolved, but malformed Director JSON prevented a clean narration response.',
          updates: [],
        };
      }
    }
  }
}

async function generateWorldAdvanceResponse(provider, worldAdvancePrompt, options = {}) {
  const raw = await generateText(provider, worldAdvancePrompt, {
    telemetryCalls: options.telemetryCalls,
    purpose: options.purpose || 'world_advance',
    signal: options.signal,
    model: options.model,
  });
  try {
    return parseWorldAdvanceResponse(raw);
  } catch (error) {
    const repairPrompt = buildDirectorRepairPrompt(worldAdvancePrompt, raw, error.message);
    const repairedRaw = await generateText(provider, repairPrompt, {
      telemetryCalls: options.telemetryCalls,
      purpose: 'world_advance_repair',
      signal: options.signal,
      model: options.model,
    });
    return parseWorldAdvanceResponse(repairedRaw);
  }
}

async function handleWorldAdvance(body) {
  const { campaignId, provider, model: requestedModel, minutes, reason } = body;
  const elapsedMinutes = Number(minutes);
  if (!campaignId || !Number.isInteger(elapsedMinutes) || elapsedMinutes < 1 || elapsedMinutes > 720 || !reason?.trim()) {
    throw new Error('Campaign, provider, 1-720 minutes, and a GM reason are required.');
  }
  const model = validateProviderModel(provider, requestedModel);
  const state = getCampaignState(campaignId);
  if (!state) throw new Error('Campaign not found.');

  const prompt = buildWorldAdvancePrompt(state.world, {
    minutes: elapsedMinutes,
    reason: reason.trim(),
  });
  const telemetryCalls = [];
  const director = await generateWorldAdvanceResponse(provider, prompt, { telemetryCalls, model });
  const proposals = Array.isArray(director.updates) ? director.updates : [];
  const validation = prepareWorldUpdates(campaignId, proposals, {
    allowedTypes: ['event', 'clock', 'agenda', 'fact', 'scene_state'],
  });
  return advanceWorld({
    campaignId,
    minutes: elapsedMinutes,
    reason: reason.trim(),
    provider,
    model,
    summary: director.summary,
    proposals,
    acceptedUpdates: validation.accepted,
    rejectedUpdates: validation.rejected,
    telemetry: summarizeTelemetry(telemetryCalls, {
      kind: 'world_advance',
    }),
  });
}

async function handleOffscreenUpdateProposal(body) {
  const { campaignId, provider, model: requestedModel, minutes, reason, focus = [], intensity = 'normal' } = body;
  const elapsedMinutes = Number(minutes);
  if (!campaignId || !Number.isInteger(elapsedMinutes) || elapsedMinutes < 1 || elapsedMinutes > 43200 || !reason?.trim()) {
    throw new Error('Campaign, provider, 1-43200 minutes, and an offscreen reason are required.');
  }
  const model = validateProviderModel(provider, requestedModel);
  const state = getCampaignState(campaignId);
  if (!state) throw new Error('Campaign not found.');
  const cleanFocus = Array.isArray(focus) ? focus.map(item => String(item || '').trim()).filter(Boolean).slice(0, 12) : [];
  const cleanIntensity = ['quiet', 'normal', 'volatile'].includes(intensity) ? intensity : 'normal';

  const prompt = buildWorldAdvancePrompt(state.world, {
    minutes: elapsedMinutes,
    reason: reason.trim(),
    focus: cleanFocus,
    intensity: cleanIntensity,
    mode: 'offscreen',
  });
  const telemetryCalls = [];
  const director = await generateWorldAdvanceResponse(provider, prompt, {
    telemetryCalls,
    purpose: 'offscreen_update_proposal',
    model,
  });
  const proposals = Array.isArray(director.updates) ? director.updates : [];
  const validation = prepareWorldUpdates(campaignId, proposals, {
    allowedTypes: ['event', 'clock', 'agenda', 'fact', 'scene_state'],
  });
  return {
    kind: 'offscreen_update_proposal',
    campaignId,
    provider,
    model,
    minutes: elapsedMinutes,
    reason: reason.trim(),
    focus: cleanFocus,
    intensity: cleanIntensity,
    summary: director.summary,
    proposals,
    acceptedUpdates: validation.accepted,
    rejectedUpdates: validation.rejected,
    telemetry: summarizeTelemetry(telemetryCalls, {
      kind: 'offscreen_update_proposal',
    }),
  };
}

function proposalForOffscreenApply(update = {}) {
  if (update?.type !== 'fact' || update.subject || !update.subjectRef?.name) return update;
  return {
    ...update,
    subject: update.subjectRef.name,
    knownBy: Array.isArray(update.knownBy)
      ? update.knownBy.map(holder => typeof holder === 'string' ? holder : holder?.name).filter(Boolean)
      : update.knownBy,
    subjectRef: undefined,
  };
}

function handleOffscreenUpdateApply(body) {
  const { campaignId, provider, model, minutes, reason, focus = [], intensity = 'normal', summary, proposals = [] } = body;
  const elapsedMinutes = Number(minutes);
  if (!campaignId || !Number.isInteger(elapsedMinutes) || elapsedMinutes < 1 || elapsedMinutes > 43200 || !reason?.trim()) {
    throw new Error('Campaign, 1-43200 minutes, and an offscreen reason are required to apply updates.');
  }
  const state = getCampaignState(campaignId);
  if (!state) throw new Error('Campaign not found.');
  const proposalUpdates = Array.isArray(proposals) ? proposals.map(proposalForOffscreenApply) : [];
  const validation = prepareWorldUpdates(campaignId, proposalUpdates, {
    allowedTypes: ['event', 'clock', 'agenda', 'fact', 'scene_state'],
  });
  return advanceWorld({
    campaignId,
    minutes: elapsedMinutes,
    reason: `Offscreen update: ${reason.trim()}`,
    provider: provider || 'manual',
    model: model || getDefaultModel(provider) || 'offscreen-review',
    summary: summary?.trim() || `Offscreen world update after ${elapsedMinutes} minute${elapsedMinutes === 1 ? '' : 's'}.`,
    proposals: proposalUpdates,
    acceptedUpdates: validation.accepted,
    rejectedUpdates: validation.rejected,
    telemetry: {
      kind: 'offscreen_update_apply',
      focus: Array.isArray(focus) ? focus.map(item => String(item || '').trim()).filter(Boolean).slice(0, 12) : [],
      intensity: ['quiet', 'normal', 'volatile'].includes(intensity) ? intensity : 'normal',
      acceptedCount: validation.accepted.length,
      rejectedCount: validation.rejected.length,
    },
    maxMinutes: 43200,
  });
}

async function handleAfterActionReport(body) {
  const { campaignId, provider, model: requestedModel, sessionId, includeGmNotes = false, includeMechanics = false } = body;
  if (!campaignId) throw new Error('Campaign is required.');
  const model = validateProviderModel(provider, requestedModel);
  const journal = getSessionJournal(campaignId, sessionId || null);
  if (!journal) throw new Error('Campaign not found.');
  const prompt = buildAfterActionReportPrompt(journal, {
    includeGmNotes,
    includeMechanics,
  });
  const telemetryCalls = [];
  const markdown = stripMarkdownFence(await generateText(provider, prompt, {
    telemetryCalls,
    purpose: includeGmNotes ? 'after_action_report_gm' : 'after_action_report',
    model,
  }));
  const filename = `${slugForFileName(journal.campaign.name)}-${slugForFileName(journal.session.title, 'session')}-chronicle-journal.md`;
  return {
    markdown,
    filename,
    provider,
    model,
    mode: includeGmNotes ? 'gm_dossier' : 'narrative_chronicle',
    includeMechanics: Boolean(includeMechanics),
    generatedAt: new Date().toISOString(),
    telemetry: summarizeTelemetry(telemetryCalls, {
      kind: 'after_action_report',
    }),
  };
}

async function handlePreviouslyOn(body) {
  const { campaignId, provider, model: requestedModel, sessionId, includeGmNotes = false } = body;
  if (!campaignId) throw new Error('Campaign is required.');
  const model = validateProviderModel(provider, requestedModel);
  const journal = getPreviouslyOnJournal(campaignId, sessionId || null);
  if (!journal) throw new Error('Campaign not found.');
  const prompt = buildPreviouslyOnPrompt(journal, {
    includeGmNotes,
  });
  const telemetryCalls = [];
  const markdown = stripMarkdownFence(await generateText(provider, prompt, {
    telemetryCalls,
    purpose: includeGmNotes ? 'previously_on_gm' : 'previously_on',
    model,
  }));
  const filename = `${slugForFileName(journal.campaign.name)}-${slugForFileName(journal.session.title, 'session')}-previously-on.md`;
  return {
    markdown,
    filename,
    provider,
    model,
    mode: includeGmNotes ? 'gm_reminder' : 'player_previously_on',
    generatedAt: new Date().toISOString(),
    telemetry: summarizeTelemetry(telemetryCalls, {
      kind: 'previously_on',
    }),
  };
}

async function handleSessionPrep(body) {
  const { campaignId, provider, model: requestedModel, focus = [], tone = '', length = 'standard' } = body;
  if (!campaignId) throw new Error('Campaign is required.');
  const model = validateProviderModel(provider, requestedModel);
  const state = getCampaignState(campaignId);
  if (!state) throw new Error('Campaign not found.');
  const prepPacket = compactWorldForSessionPrep(state, { focus, tone, length });
  const prompt = buildSessionPrepPrompt(prepPacket);
  const telemetryCalls = [];
  const markdown = stripMarkdownFence(await generateText(provider, prompt, {
    telemetryCalls,
    purpose: 'session_prep',
    model,
  }));
  const filename = `${slugForFileName(state.campaign.name)}-tonights-prep.md`;
  return {
    markdown,
    filename,
    provider,
    model,
    generatedAt: new Date().toISOString(),
    focus: prepPacket.focus,
    tone: prepPacket.desiredTone,
    length: prepPacket.desiredLength,
    planningItemCount: prepPacket.planningItems.length,
    telemetry: summarizeTelemetry(telemetryCalls, {
      kind: 'session_prep',
    }),
  };
}

function completeOrReviewPlayerTurn(payload) {
  const state = getCampaignState(payload.campaignId);
  if (!state) throw new Error('Campaign not found.');
  const risks = classifyHighRiskTurn({
    storytellerReply: payload.storytellerReply,
    acceptedUpdates: payload.acceptedUpdates,
    world: state.world,
  });
  const enabled = state.campaign.metadata?.settings?.reviewHighRiskTurns === true;
  const review = highRiskReviewReport({ enabled, risks });
  const nextPayload = {
    ...payload,
    telemetry: {
      ...(payload.telemetry || {}),
      highRiskReview: review,
    },
  };
  if (review.required) {
    return createPendingTurnReview({
      ...nextPayload,
      risks,
    });
  }
  return completePlayerTurn(nextPayload);
}

async function handleCampaignTurn(body, execution = null) {
  const { campaignId, provider, model: requestedModel, prompt, sceneIndex = 1, retryMessageId = null } = body;
  const requestedPlayerMessage = String(body.playerMessage || '').trim();
  if (!campaignId || !requestedPlayerMessage || !prompt?.trim()) {
    throw new Error('Campaign, player message, and prompt are required.');
  }

  const model = validateProviderModel(provider, requestedModel);
  if (requestedPlayerMessage.length > playerMessageLimitChars) throw new RequestValidationError(`Player message must be ${playerMessageLimitChars.toLocaleString()} characters or fewer.`, 'player_message_too_long');
  if (prompt.length > promptLimitChars) throw new RequestValidationError(`Storyteller prompt must be ${promptLimitChars.toLocaleString()} characters or fewer.`, 'prompt_too_long');
  execution?.throwIfAborted();
  const pendingTurn = retryMessageId
    ? restartFailedPlayerTurn({ campaignId, playerMessageId: retryMessageId, provider, model })
    : startPlayerTurn({ campaignId, playerMessage: requestedPlayerMessage, provider, model });
  const playerMessage = pendingTurn.playerMessage || requestedPlayerMessage;

  try {
    execution?.setStage('retrieving_context');
    const gameSystem = getGameSystemForCampaignState(pendingTurn.state);
    const telemetryCalls = [];
    const loreContext = retrieveRelevantLore(campaignId, {
      playerMessage: playerMessage.trim(),
      prompt,
      world: pendingTurn.state.world,
    });
    execution?.throwIfAborted();
    execution?.setStage('checking_mechanics');
    const directorWorld = {
      ...pendingTurn.state.world,
      relevantLore: loreContext,
    };
    const wakingRouse = playerWakesForNight(gameSystem, pendingTurn.state.world, playerMessage.trim());
    if (wakingRouse) {
      return createPausedRouseCheck({
        campaignId,
        playerMessageId: pendingTurn.messageId,
        provider,
        prompt,
        sceneIndex,
        setupNarration: `${wakingRouse.actor} wakes for the night. Roll one Rouse check before the evening settles into motion; Hunger may rise on a failed Rouse check.`,
        request: wakingRouse,
      });
    }
    const coreRouse = detectCoreRouseMechanic(gameSystem, pendingTurn.state.world, playerMessage.trim());
    if (coreRouse) {
      return createPausedRouseCheck({
        campaignId,
        playerMessageId: pendingTurn.messageId,
        provider,
        prompt,
        sceneIndex,
        setupNarration: coreRouseMechanicNarration(coreRouse),
        request: coreRouse,
      });
    }
    const sheetActivation = findSheetActivation(gameSystem, pendingTurn.state.world, playerMessage.trim());
    if (sheetActivation?.rouseChecks > 0) {
      return createPausedRouseCheck({
        campaignId,
        playerMessageId: pendingTurn.messageId,
        provider,
        prompt,
        sceneIndex,
        setupNarration: activationRouseNarration(gameSystem, sheetActivation),
        request: {
          actor: sheetActivation.actor,
          label: sheetActivation.name,
          reason: `${sheetActivation.name} requires ${sheetActivation.rouseChecks} Rouse check${sheetActivation.rouseChecks === 1 ? '' : 's'} according to the imported character sheet.`,
        },
        activation: sheetActivation,
      });
    }
    if (sheetActivation?.dicePool) {
      const activationRoll = prepareActivationRoll(campaignId, sheetActivation);
      if (activationRoll) {
        const consumedRoll = consumeMatchingManualRoll(campaignId, activationRoll, pendingTurn.messageId);
        if (consumedRoll) {
          const consumedContext = {
            ...activationRollResolutionContext(sheetActivation, consumedRoll.result),
            requestedLabel: activationRoll.label,
            requestedPoolDescription: activationRoll.poolDescription,
            actor: activationRoll.actor || consumedRoll.actor || sheetActivation.actor || 'Player Character',
            instruction: `${sheetActivation.name} was already rolled from the character sheet/manual activation. Resolve that power now without requesting it again.`,
          };
          const postRollWorld = {
            ...getCampaignState(campaignId).world,
            relevantLore: loreContext,
          };
          const postRollPrompt = buildDirectorPrompt(prompt, postRollWorld, consumedContext, { gameSystem });
          execution?.setStage('directing_scene');
          let postRollDirector = await generateDirectorResponse(provider, postRollPrompt, {
            allowRollRequest: false,
            telemetryCalls,
            purpose: 'director_after_consumed_sheet_activation_roll',
            signal: execution?.signal,
            model,
          });
          const pendingLikeRoll = {
            label: activationRoll.label,
            pool_description: activationRoll.poolDescription,
            setup_narration: activationRollNarration(gameSystem, sheetActivation),
            prompt,
            actor_name: activationRoll.actor || consumedRoll.actor || sheetActivation.actor || 'Player Character',
          };
          postRollDirector = await repairDirectorForPostRollIntent(provider, gameSystem, postRollPrompt, postRollDirector, {
            pendingRoll: pendingLikeRoll,
            rollResult: consumedContext,
          }, { telemetryCalls, signal: execution?.signal, model });
          const narrationGuard = await enforcePlayerFacingNarration({
            provider,
            gameSystem,
            directorPrompt: postRollPrompt,
            director: postRollDirector,
            playerMessage,
            world: postRollWorld,
            loreContext,
            postRollSemanticContext: {
              pendingRoll: pendingLikeRoll,
              rollResult: consumedContext,
            },
            telemetryCalls,
            allowRollRequest: false,
            signal: execution?.signal,
            model,
          });
          postRollDirector = narrationGuard.director;
          execution?.throwIfAborted();
          execution?.setStage('validating_consequences');
          const proposals = Array.isArray(postRollDirector.updates) ? postRollDirector.updates : [];
          const validation = prepareWorldUpdates(campaignId, proposals);
          const summaryContent = buildConversationSummary(pendingTurn.state.conversationSummary, sceneIndex, postRollDirector.memoryDelta || `${sheetActivation.name} resolved from a held physical roll.`);
          execution?.throwIfAborted();
          execution?.setStage('saving_turn');
          return completeOrReviewPlayerTurn({
            campaignId,
            playerMessageId: pendingTurn.messageId,
            storytellerReply: postRollDirector.narration,
            summaryContent,
            provider,
            model,
            playerMessage,
            proposals,
            acceptedUpdates: validation.accepted,
            rejectedUpdates: validation.rejected,
            loreContext,
            telemetry: summarizeTelemetry(telemetryCalls, {
              kind: 'campaign_turn',
              rollKind: 'consumed_sheet_activation_roll',
              lore: loreTelemetry(loreContext),
              narrationValidation: narrationGuard.report,
            }),
          });
        }
        return createPausedRoll({
          campaignId,
          playerMessageId: pendingTurn.messageId,
          provider,
          prompt,
          sceneIndex,
          setupNarration: activationRollNarration(gameSystem, sheetActivation),
          request: activationRoll,
          activation: sheetActivation,
        });
      }
    }

    const semanticContext = {
      playerMessage: playerMessage.trim(),
      world: pendingTurn.state.world,
    };
    const immediateRoll = fallbackRollForPlayerIntent(gameSystem, semanticContext.playerMessage, semanticContext.world);
    if (immediateRoll?.kind === 'roll_required') {
      const preparedRoll = prepareDirectorRollRequest(campaignId, gameSystem, immediateRoll, semanticContext);
      const rollValidation = preparedRoll.validation;
      if (rollValidation.accepted.length) {
        return createPausedRoll({
          campaignId,
          playerMessageId: pendingTurn.messageId,
          provider,
          prompt,
          sceneIndex,
          setupNarration: immediateRoll.narration,
          request: rollValidation.accepted[0],
        });
      }
    }

    const directorPrompt = buildDirectorPrompt(prompt, directorWorld, null, { gameSystem });
    execution?.setStage('directing_scene');
    let director = await generateDirectorResponse(provider, directorPrompt, { telemetryCalls, signal: execution?.signal, model });
    director = await repairDirectorForPlayerIntent(provider, gameSystem, directorPrompt, director, semanticContext, { telemetryCalls, signal: execution?.signal, model });
    const narrationGuard = await enforcePlayerFacingNarration({
      provider,
      gameSystem,
      directorPrompt,
      director,
      playerMessage,
      world: directorWorld,
      loreContext,
      semanticContext,
      telemetryCalls,
      signal: execution?.signal,
      model,
    });
    director = narrationGuard.director;
    execution?.throwIfAborted();
    execution?.setStage('validating_consequences');
    if (director.kind === 'roll_required') {
      const preparedRoll = prepareDirectorRollRequest(campaignId, gameSystem, director, semanticContext);
      director = preparedRoll.director;
      const rollValidation = preparedRoll.validation;
      if (!rollValidation.accepted.length) throw new Error('Director supplied an invalid roll request.');
      const rollRequest = rollValidation.accepted[0];
      const consumedRoll = consumeMatchingManualRoll(campaignId, rollRequest, pendingTurn.messageId);
      if (consumedRoll) {
        const consumedContext = {
          ...consumedRoll.result,
          kind: consumedRoll.result.consumedManualRoll?.activation?.name ? 'sheet_activation_roll' : consumedRoll.result.kind,
          activation: consumedRoll.result.consumedManualRoll?.activation,
          rollResult: consumedRoll.result,
          requestedLabel: rollRequest.label,
          requestedPoolDescription: rollRequest.poolDescription,
          actor: rollRequest.actor || consumedRoll.actor || 'Player Character',
          instruction: consumedRoll.result.consumedManualRoll?.activation?.name
            ? `${consumedRoll.result.consumedManualRoll.activation.name} was already rolled from the character sheet/manual activation. Resolve that power now without requesting it again.`
            : 'A matching manual physical roll was already resolved. Consume it now without requesting the player roll again.',
        };
        const postRollWorld = getCampaignState(campaignId).world;
        const postRollPrompt = buildDirectorPrompt(prompt, postRollWorld, consumedContext, { gameSystem });
        execution?.setStage('directing_scene');
        let postRollDirector = await generateDirectorResponse(provider, postRollPrompt, {
          allowRollRequest: false,
          telemetryCalls,
          purpose: 'director_after_consumed_manual_roll',
          signal: execution?.signal,
          model,
        });
        const pendingLikeRoll = {
          label: rollRequest.label,
          pool_description: rollRequest.poolDescription,
          setup_narration: director.narration,
          prompt,
          actor_name: rollRequest.actor || consumedRoll.actor || 'Player Character',
        };
        postRollDirector = await repairDirectorForPostRollIntent(provider, gameSystem, postRollPrompt, postRollDirector, {
          pendingRoll: pendingLikeRoll,
          rollResult: consumedContext,
        }, { telemetryCalls, signal: execution?.signal, model });
        const postRollNarrationGuard = await enforcePlayerFacingNarration({
          provider,
          gameSystem,
          directorPrompt: postRollPrompt,
          director: postRollDirector,
          playerMessage,
          world: postRollWorld,
          loreContext,
          postRollSemanticContext: {
            pendingRoll: pendingLikeRoll,
            rollResult: consumedContext,
          },
          telemetryCalls,
          allowRollRequest: false,
          signal: execution?.signal,
          model,
        });
        postRollDirector = postRollNarrationGuard.director;
        execution?.throwIfAborted();
        execution?.setStage('validating_consequences');
        const proposals = Array.isArray(postRollDirector.updates) ? postRollDirector.updates : [];
        const validation = prepareWorldUpdates(campaignId, proposals);
        const summaryContent = buildConversationSummary(pendingTurn.state.conversationSummary, sceneIndex, postRollDirector.memoryDelta || 'Pre-rolled physical roll resolved.');
        execution?.throwIfAborted();
        execution?.setStage('saving_turn');
        return completeOrReviewPlayerTurn({
          campaignId,
          playerMessageId: pendingTurn.messageId,
          storytellerReply: postRollDirector.narration,
          summaryContent,
          provider,
          model,
          playerMessage,
          proposals,
          acceptedUpdates: validation.accepted,
          rejectedUpdates: validation.rejected,
          loreContext,
          telemetry: summarizeTelemetry(telemetryCalls, {
            kind: 'campaign_turn',
            rollKind: 'consumed_manual_roll',
            lore: loreTelemetry(loreContext),
            narrationValidation: postRollNarrationGuard.report,
          }),
        });
      }
      return createPausedRoll({
        campaignId,
        playerMessageId: pendingTurn.messageId,
        provider,
        prompt,
        sceneIndex,
        setupNarration: director.narration,
        request: rollRequest,
      });
    }
    if (director.kind === 'rouse_check_required') {
      return createPausedRouseCheck({
        campaignId,
        playerMessageId: pendingTurn.messageId,
        provider,
        prompt,
        sceneIndex,
        setupNarration: director.narration,
        request: director.rouseRequest,
      });
    }
    const proposals = Array.isArray(director.updates) ? director.updates : [];
    const validation = prepareWorldUpdates(campaignId, proposals);
    const summaryContent = buildConversationSummary(pendingTurn.state.conversationSummary, sceneIndex, director.memoryDelta || 'No durable change recorded.');
    execution?.throwIfAborted();
    execution?.setStage('saving_turn');
    return completeOrReviewPlayerTurn({
      campaignId,
      playerMessageId: pendingTurn.messageId,
      storytellerReply: director.narration,
      summaryContent,
      provider,
      model,
      playerMessage,
      proposals,
      acceptedUpdates: validation.accepted,
      rejectedUpdates: validation.rejected,
      loreContext,
      telemetry: summarizeTelemetry(telemetryCalls, {
        kind: 'campaign_turn',
        lore: loreTelemetry(loreContext),
        narrationValidation: narrationGuard.report,
      }),
    });
  } catch (error) {
    failPlayerTurn(pendingTurn.messageId, error);
    throw error;
  }
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  const pathParts = url.pathname.split('/').filter(Boolean);
  let activeTurnExecution = null;

  if (request.method === 'GET' && url.pathname === '/api/health') {
    const availability = {
      gemini: Boolean(geminiApiKey),
      openai: Boolean(process.env.OPENAI_API_KEY),
      ...(deterministicProviderEnabled ? { deterministic: true } : {}),
    };
    sendJson(response, 200, {
      providers: availability,
      providerCatalog: providerCatalog({ includeDeterministic: deterministicProviderEnabled, availability }),
      limits: { requestBytes: requestLimitBytes, importBytes: importLimitBytes },
    });
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/providers') {
    const availability = {
      gemini: Boolean(geminiApiKey),
      openai: Boolean(process.env.OPENAI_API_KEY),
      ...(deterministicProviderEnabled ? { deterministic: true } : {}),
    };
    sendJson(response, 200, {
      providers: providerCatalog({ includeDeterministic: deterministicProviderEnabled, availability }),
    });
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/game-systems') {
    sendJson(response, 200, { systems: listGameSystems() });
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/recovery/health') {
    try {
      sendJson(response, 200, getDatabaseRecoveryHealth());
    } catch (error) {
      sendJson(response, 500, { error: error.message || 'Unable to inspect recovery health.' });
    }
    return;
  }

  if (
    request.method === 'GET'
    && pathParts.length === 6
    && pathParts[0] === 'api'
    && pathParts[1] === 'campaigns'
    && pathParts[3] === 'turn-requests'
    && pathParts[5] === 'status'
  ) {
    const execution = turnExecutions.get(pathParts[4]);
    if (!execution || execution.campaignId !== pathParts[2]) {
      sendJson(response, 404, { error: 'Turn request status is no longer available.' });
      return;
    }
    sendJson(response, 200, publicTurnExecution(execution));
    return;
  }

  if (
    request.method === 'POST'
    && pathParts.length === 6
    && pathParts[0] === 'api'
    && pathParts[1] === 'campaigns'
    && pathParts[3] === 'turn-requests'
    && pathParts[5] === 'cancel'
  ) {
    const execution = turnExecutions.get(pathParts[4]);
    if (!execution || execution.campaignId !== pathParts[2]) {
      sendJson(response, 404, { error: 'Active turn request not found.' });
      return;
    }
    if (execution.status !== 'in_progress') {
      sendJson(response, 409, { error: 'This turn request is no longer running.', ...publicTurnExecution(execution) });
      return;
    }
    execution.controller.abort(new TurnCancelledError());
    execution.status = 'cancelling';
    execution.stageLabel = 'Cancelling safely';
    execution.updatedAt = new Date().toISOString();
    sendJson(response, 202, publicTurnExecution(execution));
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/recovery/checkpoints') {
    try {
      sendJson(response, 200, { checkpoints: listDatabaseCheckpoints() });
    } catch (error) {
      sendJson(response, 500, { error: error.message || 'Unable to list checkpoints.' });
    }
    return;
  }

  if (
    request.method === 'GET'
    && pathParts.length === 4
    && pathParts[0] === 'api'
    && pathParts[1] === 'campaigns'
    && pathParts[3] === 'checkpoints'
  ) {
    try {
      const campaign = getCampaignState(pathParts[2]);
      if (!campaign) {
        sendJson(response, 404, { error: 'Campaign not found.' });
        return;
      }
      sendJson(response, 200, {
        checkpoints: listDatabaseCheckpoints({ campaignId: pathParts[2] }),
      });
    } catch (error) {
      sendJson(response, 500, { error: error.message || 'Unable to list checkpoints.' });
    }
    return;
  }

  if (
    request.method === 'GET'
    && pathParts.length === 4
    && pathParts[0] === 'api'
    && pathParts[1] === 'campaigns'
    && pathParts[3] === 'undo-last-turn'
  ) {
    try {
      sendJson(response, 200, getLastTurnUndoPreview(pathParts[2]));
    } catch (error) {
      sendJson(response, 404, { error: error.message || 'Unable to inspect the latest turn.' });
    }
    return;
  }

  if (
    request.method === 'GET'
    && pathParts.length === 5
    && pathParts[0] === 'api'
    && pathParts[1] === 'recovery'
    && pathParts[2] === 'checkpoints'
    && pathParts[4] === 'verify'
  ) {
    try {
      const verification = await verifyDatabaseCheckpoint(pathParts[3]);
      sendJson(response, verification.valid ? 200 : 409, verification);
    } catch (error) {
      sendJson(response, 404, { error: error.message || 'Checkpoint not found.' });
    }
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/campaigns/active') {
    sendJson(response, 200, getOrCreateActiveCampaign());
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/campaigns') {
    sendJson(response, 200, listCampaigns());
    return;
  }

  if (request.method === 'GET' && pathParts.length === 3 && pathParts[0] === 'api' && pathParts[1] === 'campaigns') {
    const campaign = getCampaignState(pathParts[2]);
    if (!campaign) {
      sendJson(response, 404, { error: 'Campaign not found.' });
      return;
    }
    sendJson(response, 200, campaign);
    return;
  }

  if (request.method === 'GET' && pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'journal') {
    const journal = getSessionJournal(pathParts[2], url.searchParams.get('sessionId'));
    if (!journal) {
      sendJson(response, 404, { error: 'Campaign not found.' });
      return;
    }
    sendJson(response, 200, journal);
    return;
  }

  if (request.method !== 'POST') {
    sendJson(response, 404, { error: 'Not found.' });
    return;
  }

  try {
    const body = await readRequestBody(request, url.pathname.includes('/import') ? importLimitBytes : requestLimitBytes);
    const checkpointPolicy = getMutationCheckpointPolicy(url, pathParts);
    const idempotencyPolicy = getIdempotencyPolicy(url, pathParts);
    if (idempotencyPolicy) {
      const ready = await prepareIdempotentMutation({
        request,
        response,
        body,
        idempotencyPolicy,
        checkpointPolicy,
      });
      if (!ready) return;
    } else {
      await checkpointBeforeMutation(checkpointPolicy);
    }

    if (url.pathname === '/api/campaigns') {
      sendJson(response, 201, createCampaign(body));
      return;
    }

    if (url.pathname === '/api/campaigns/import') {
      sendJson(response, 201, importCampaign(body));
      return;
    }

    if (
      pathParts.length === 4
      && pathParts[0] === 'api'
      && pathParts[1] === 'campaigns'
      && pathParts[3] === 'open'
    ) {
      sendJson(response, 200, openCampaign(pathParts[2]));
      return;
    }

    if (
      pathParts.length === 4
      && pathParts[0] === 'api'
      && pathParts[1] === 'campaigns'
      && pathParts[3] === 'archive'
    ) {
      sendJson(response, 200, archiveCampaign(pathParts[2]));
      return;
    }

    if (
      pathParts.length === 4
      && pathParts[0] === 'api'
      && pathParts[1] === 'campaigns'
      && pathParts[3] === 'fork'
    ) {
      if (body.confirmation !== 'FORK') {
        sendJson(response, 400, { error: 'Fork confirmation is required.' });
        return;
      }
      sendJson(response, 201, forkCampaign(pathParts[2], { name: body.name }));
      return;
    }

    if (
      pathParts.length === 5
      && pathParts[0] === 'api'
      && pathParts[1] === 'recovery'
      && pathParts[2] === 'checkpoints'
      && pathParts[4] === 'restore'
    ) {
      if (body.confirmation !== 'RESTORE') {
        sendJson(response, 400, { error: 'Restore confirmation is required.' });
        return;
      }
      sendJson(response, 200, await restoreDatabaseCheckpoint(pathParts[3]));
      return;
    }

    if (
      pathParts.length === 4
      && pathParts[0] === 'api'
      && pathParts[1] === 'campaigns'
      && pathParts[3] === 'undo-last-turn'
    ) {
      if (body.confirmation !== 'UNDO') {
        sendJson(response, 400, { error: 'Undo confirmation is required.' });
        return;
      }
      sendJson(response, 200, await undoLastCampaignTurn(pathParts[2]));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'sessions') {
      sendJson(response, 201, createCampaignSession(pathParts[2], body.title));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'turn') {
      const requestId = response[IDEMPOTENCY_CONTEXT]?.requestId || String(body.requestId || '').trim();
      activeTurnExecution = beginTurnExecution(pathParts[2], requestId);
      const campaign = await handleCampaignTurn({ ...body, campaignId: pathParts[2] }, activeTurnExecution);
      finishTurnExecution(activeTurnExecution, 'completed');
      sendJson(response, 200, campaign);
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'world-advance') {
      sendJson(response, 200, await handleWorldAdvance({ ...body, campaignId: pathParts[2] }));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'offscreen-proposal') {
      sendJson(response, 200, await handleOffscreenUpdateProposal({ ...body, campaignId: pathParts[2] }));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'offscreen-apply') {
      sendJson(response, 200, handleOffscreenUpdateApply({ ...body, campaignId: pathParts[2] }));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'after-action-report') {
      sendJson(response, 200, await handleAfterActionReport({ ...body, campaignId: pathParts[2] }));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'previously-on') {
      sendJson(response, 200, await handlePreviouslyOn({ ...body, campaignId: pathParts[2] }));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'session-prep') {
      sendJson(response, 200, await handleSessionPrep({ ...body, campaignId: pathParts[2] }));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'journal-curation') {
      sendJson(response, 200, updateJournalEntryCuration(pathParts[2], body));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'game-system') {
      sendJson(response, 200, updateCampaignGamePackage(pathParts[2], body.gamePackageId));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'review-settings') {
      sendJson(response, 200, updateCampaignReviewSettings(pathParts[2], body));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'runtime-settings') {
      const model = validateProviderModel(body.provider, body.model);
      sendJson(response, 200, updateCampaignRuntimeSettings(pathParts[2], { ...body, model }));
      return;
    }

    if (
      pathParts.length === 6
      && pathParts[0] === 'api'
      && pathParts[1] === 'campaigns'
      && pathParts[3] === 'turn-reviews'
      && ['approve', 'reject'].includes(pathParts[5])
    ) {
      sendJson(response, 200, resolvePendingTurnReview(pathParts[2], pathParts[4], {
        decision: pathParts[5],
        note: body.note,
      }));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'rolls') {
      const gameSystem = getGameSystemForCampaign(pathParts[2]);
      const pendingRoll = body.rollRequestId ? getPendingRollRequest(pathParts[2], body.rollRequestId) : null;
      if ((pendingRoll?.request_kind || 'roll') === 'rouse_check') {
        const result = gameSystem.rouse.resolveCheck({ die: Number(body.rouseDie ?? body.die) });
        const resolved = recordRouseCheck({
          campaignId: pathParts[2],
          result,
          actorName: pendingRoll.actor_name || body.actorName || 'Player Character',
          rollRequestId: body.rollRequestId || null,
          label: pendingRoll.label || body.label || 'Rouse check',
          reason: pendingRoll.pool_description || body.reason || 'Rouse check resolved.',
        });
        const activation = (() => {
          try {
            const parsed = JSON.parse(pendingRoll.activation_json || '{}');
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
          } catch {
            return null;
          }
        })();
        if (activation?.kind === 'mend_superficial_health') {
          const campaign = applyMendSuperficialHealth(
            pathParts[2],
            activation.actor || pendingRoll.actor_name || 'Player Character',
            activation.healSuperficialHealth || 1,
          );
          sendJson(response, 201, { result: resolved, campaign });
          return;
        }
        if (activation?.rouseChecks && (activation.rouseResolved || 0) + 1 < activation.rouseChecks) {
          const nextActivation = {
            ...activation,
            rouseResolved: (activation.rouseResolved || 0) + 1,
          };
          const campaign = createPausedRouseCheck({
            campaignId: pathParts[2],
            playerMessageId: pendingRoll.player_message_id,
            provider: pendingRoll.provider,
            prompt: pendingRoll.prompt,
            sceneIndex: pendingRoll.scene_index || 1,
            setupNarration: activationRouseNarration(gameSystem, nextActivation),
            request: {
              actor: activation.actor || pendingRoll.actor_name || 'Player Character',
              label: activation.name || pendingRoll.label || 'Rouse check',
              reason: `${activation.name || pendingRoll.label} requires ${activation.rouseChecks} Rouse checks according to the imported character sheet.`,
            },
            activation: nextActivation,
          });
          sendJson(response, 201, { result: resolved, campaign });
          return;
        }
        if (activation?.kind === 'mend_aggravated_health') {
          const campaign = applyMendAggravatedHealth(
            pathParts[2],
            activation.actor || pendingRoll.actor_name || 'Player Character',
            {
              actorEntityId: activation.actorEntityId,
              sessionId: activation.sessionId,
              nightKey: activation.nightKey,
              amount: activation.healAggravatedHealth || 1,
            },
          );
          sendJson(response, 201, { result: resolved, campaign });
          return;
        }
        if (activation?.dicePool) {
          const activationRoll = prepareActivationRoll(pathParts[2], activation);
          if (!activationRoll) throw new Error('Unable to prepare the sheet power roll.');
          const campaign = createPausedRoll({
            campaignId: pathParts[2],
            playerMessageId: pendingRoll.player_message_id,
            provider: pendingRoll.provider,
            prompt: pendingRoll.prompt,
            sceneIndex: pendingRoll.scene_index || 1,
            setupNarration: activationRollNarration(gameSystem, activation, resolved),
            request: activationRoll,
            activation,
          });
          sendJson(response, 201, { result: resolved, campaign });
          return;
        }
        if (pendingRoll?.prompt) {
          const telemetryCalls = [];
          const state = getCampaignState(pathParts[2]);
          const playerMessage = pendingTurnPlayerMessage(state, pendingRoll, body.playerMessage || 'Rouse check resolved.');
          const loreContext = retrieveRelevantLore(pathParts[2], {
            playerMessage,
            prompt: pendingRoll.prompt,
            world: state.world,
          });
          const directorWorld = {
            ...state.world,
            relevantLore: loreContext,
          };
          const rollContext = activation?.name ? activationResolutionContext(gameSystem, activation, resolved) : resolved;
          const directorPrompt = buildDirectorPrompt(
            pendingRoll.prompt,
            directorWorld,
            rollContext,
            { gameSystem },
          );
          let director = await generateDirectorResponse(pendingRoll.provider, directorPrompt, {
            allowRollRequest: false,
            telemetryCalls,
            purpose: activation?.name ? 'director_after_activation_rouse' : 'director_after_rouse',
            model: pendingRoll.model,
          });
          const narrationGuard = await enforcePlayerFacingNarration({
            provider: pendingRoll.provider,
            gameSystem,
            directorPrompt,
            director,
            playerMessage,
            world: directorWorld,
            loreContext,
            postRollSemanticContext: {
              pendingRoll,
              rollResult: rollContext,
            },
            telemetryCalls,
            allowRollRequest: false,
            model: pendingRoll.model,
          });
          director = narrationGuard.director;
          const proposals = Array.isArray(director.updates) ? director.updates : [];
          const validation = preparePostRouseWorldUpdates(pathParts[2], proposals, {
            actorName: pendingRoll.actor_name || 'Player Character',
          });
          const summaryContent = buildConversationSummary(state.conversationSummary, pendingRoll.scene_index || 1, director.memoryDelta || 'Rouse check resolved.');
          completeOrReviewPlayerTurn({
            campaignId: pathParts[2],
            playerMessageId: pendingRoll.player_message_id,
            storytellerReply: director.narration,
            summaryContent,
            provider: pendingRoll.provider,
            model: pendingRoll.model || getDefaultModel(pendingRoll.provider),
            playerMessage,
            proposals,
            acceptedUpdates: validation.accepted,
            rejectedUpdates: validation.rejected,
            loreContext,
            telemetry: summarizeTelemetry(telemetryCalls, {
              kind: 'post_roll_turn',
              rollKind: 'rouse_check',
              lore: loreTelemetry(loreContext),
              narrationValidation: narrationGuard.report,
            }),
          });
        }
        sendJson(response, 201, { result: resolved, campaign: getCampaignState(pathParts[2]) });
        return;
      }
      const rollInput = prepareRollInput(body, pendingRoll);
      const result = gameSystem.dice.resolveRoll(rollInput);
      recordRoll({
        campaignId: pathParts[2],
        label: body.label || 'Player roll',
        poolDescription: body.poolDescription || 'Unspecified pool',
        result,
        actorName: pendingRoll?.actor_name || body.actorName || 'Player Character',
        rollRequestId: body.rollRequestId || null,
      });
      const activation = parseActivationJson(pendingRoll?.activation_json);
      if (activation?.kind === 'beast_frenzy_resistance') {
        const campaign = resolveBeastResistanceRoll(pathParts[2], activation.beastTriggerId, result);
        sendJson(response, 201, { result, campaign });
        return;
      }
      if (activation?.kind === 'conflict_opposed_check') {
        const campaign = resolveConflictOpposedRoll(
          pathParts[2],
          activation.conflictId,
          activation.checkId,
          activation.side,
          result,
        );
        sendJson(response, 201, { result, campaign });
        return;
      }
      if (pendingRoll?.prompt) {
        const telemetryCalls = [];
        const state = getCampaignState(pathParts[2]);
        const playerMessage = pendingTurnPlayerMessage(state, pendingRoll, body.playerMessage || 'Physical roll resolved.');
        const loreContext = retrieveRelevantLore(pathParts[2], {
          playerMessage,
          prompt: pendingRoll.prompt,
          world: state.world,
        });
        const directorWorld = {
          ...state.world,
          relevantLore: loreContext,
        };
        const rollContext = activationRollResolutionContext(activation, result);
        const directorPrompt = buildDirectorPrompt(pendingRoll.prompt, directorWorld, rollContext, { gameSystem });
        let director = await generateDirectorResponse(pendingRoll.provider, directorPrompt, {
          allowRollRequest: false,
          telemetryCalls,
          purpose: activation?.name ? 'director_after_activation_roll' : 'director_after_physical_roll',
          model: pendingRoll.model,
        });
        director = await repairDirectorForPostRollIntent(pendingRoll.provider, gameSystem, directorPrompt, director, {
          pendingRoll,
          rollResult: rollContext,
        }, { telemetryCalls, model: pendingRoll.model });
        const narrationGuard = await enforcePlayerFacingNarration({
          provider: pendingRoll.provider,
          gameSystem,
          directorPrompt,
          director,
          playerMessage,
          world: directorWorld,
          loreContext,
          postRollSemanticContext: {
            pendingRoll,
            rollResult: rollContext,
          },
          telemetryCalls,
          allowRollRequest: false,
          model: pendingRoll.model,
        });
        director = narrationGuard.director;
        const proposals = Array.isArray(director.updates) ? director.updates : [];
        const validation = prepareWorldUpdates(pathParts[2], proposals);
        const summaryContent = buildConversationSummary(state.conversationSummary, pendingRoll.scene_index || 1, director.memoryDelta || 'Physical roll resolved.');
        completeOrReviewPlayerTurn({
          campaignId: pathParts[2],
          playerMessageId: pendingRoll.player_message_id,
          storytellerReply: director.narration,
          summaryContent,
          provider: pendingRoll.provider,
          model: pendingRoll.model || getDefaultModel(pendingRoll.provider),
          playerMessage,
          proposals,
          acceptedUpdates: validation.accepted,
          rejectedUpdates: validation.rejected,
          loreContext,
          telemetry: summarizeTelemetry(telemetryCalls, {
            kind: 'post_roll_turn',
            rollKind: 'physical_roll',
            lore: loreTelemetry(loreContext),
            narrationValidation: narrationGuard.report,
          }),
        });
      }
      sendJson(response, 201, { result, campaign: getCampaignState(pathParts[2]) });
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'roll-requests') {
      sendJson(response, 201, createManualRollRequest(pathParts[2], body));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'rouse-checks') {
      sendJson(response, 201, createManualRouseCheckRequest(pathParts[2], body));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'sheet-activations') {
      sendJson(response, 201, createSheetActivationRequest(pathParts[2], body));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'mend-superficial-health') {
      sendJson(response, 201, createMendSuperficialHealthRequest(pathParts[2], body));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'mend-aggravated-health') {
      sendJson(response, 201, createMendAggravatedHealthRequest(pathParts[2], body));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'recover-willpower') {
      sendJson(response, 200, recoverCharacterWillpower(pathParts[2], body));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'damage') {
      sendJson(response, 200, applyCharacterDamage(pathParts[2], body));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'player-state') {
      sendJson(response, 200, updatePlayerState(pathParts[2], body));
      return;
    }

    if (pathParts.length === 5 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'character-sheets' && pathParts[4] === 'import') {
      sendJson(response, 200, importCharacterSheet(pathParts[2], body));
      return;
    }

    if (pathParts.length === 6 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'character-sheets' && pathParts[5] === 'state') {
      sendJson(response, 200, updateCharacterSheetState(pathParts[2], pathParts[4], body));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'character-effects') {
      sendJson(response, 201, createCharacterEffect(pathParts[2], body));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'beast-triggers') {
      sendJson(response, 201, createBeastTrigger(pathParts[2], body));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'conflicts') {
      sendJson(response, 201, createConflict(pathParts[2], body));
      return;
    }

    if (
      pathParts.length === 6
      && pathParts[0] === 'api'
      && pathParts[1] === 'campaigns'
      && pathParts[3] === 'conflicts'
      && pathParts[5] === 'advance'
    ) {
      sendJson(response, 200, advanceConflictTurn(pathParts[2], pathParts[4], body));
      return;
    }

    if (
      pathParts.length === 6
      && pathParts[0] === 'api'
      && pathParts[1] === 'campaigns'
      && pathParts[3] === 'conflicts'
      && pathParts[5] === 'opposed-checks'
    ) {
      sendJson(response, 201, requestConflictOpposedCheck(pathParts[2], pathParts[4], body));
      return;
    }

    if (
      pathParts.length === 8
      && pathParts[0] === 'api'
      && pathParts[1] === 'campaigns'
      && pathParts[3] === 'conflicts'
      && pathParts[5] === 'opposed-checks'
      && pathParts[7] === 'damage'
    ) {
      sendJson(response, 200, resolveConflictDamage(pathParts[2], pathParts[4], pathParts[6], body.suggestionId, body));
      return;
    }

    if (
      pathParts.length === 6
      && pathParts[0] === 'api'
      && pathParts[1] === 'campaigns'
      && pathParts[3] === 'conflicts'
      && pathParts[5] === 'end'
    ) {
      sendJson(response, 200, endConflict(pathParts[2], pathParts[4], body));
      return;
    }

    if (
      pathParts.length === 6
      && pathParts[0] === 'api'
      && pathParts[1] === 'campaigns'
      && pathParts[3] === 'beast-triggers'
      && pathParts[5] === 'resolve'
    ) {
      sendJson(response, 200, resolveBeastTrigger(pathParts[2], pathParts[4], body));
      return;
    }

    if (
      pathParts.length === 6
      && pathParts[0] === 'api'
      && pathParts[1] === 'campaigns'
      && pathParts[3] === 'character-effects'
      && pathParts[5] === 'resolve'
    ) {
      sendJson(response, 200, resolveCharacterEffect(pathParts[2], pathParts[4], body));
      return;
    }

    if (pathParts.length === 5 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'lore-sources' && pathParts[4] === 'import') {
      sendJson(response, 200, importLoreSource(pathParts[2], body));
      return;
    }

    if (
      pathParts.length === 6
      && pathParts[0] === 'api'
      && pathParts[1] === 'campaigns'
      && pathParts[3] === 'lore-sources'
      && pathParts[5] === 'refresh-preview'
    ) {
      sendJson(response, 200, previewLoreSourceRefresh(pathParts[2], pathParts[4]));
      return;
    }

    if (
      pathParts.length === 6
      && pathParts[0] === 'api'
      && pathParts[1] === 'campaigns'
      && pathParts[3] === 'lore-sources'
      && pathParts[5] === 'refresh'
    ) {
      sendJson(response, 200, refreshLoreSourceFromFile(pathParts[2], pathParts[4], {
        expectedHash: body.expectedHash,
      }));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'scene-state') {
      sendJson(response, 200, updateSceneState(pathParts[2], body));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'agendas') {
      sendJson(response, 200, upsertAgenda(pathParts[2], body));
      return;
    }

    if (pathParts.length === 5 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'actors' && pathParts[4]) {
      sendJson(response, 200, updateActorIntentProfile(pathParts[2], pathParts[4], body));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'relationship-memories') {
      sendJson(response, 200, updateRelationshipMemory(pathParts[2], body));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'planning-items') {
      sendJson(response, 200, upsertChroniclePlanningItem(pathParts[2], body));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'notes') {
      sendJson(response, 200, upsertCampaignNote(pathParts[2], body));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'progression') {
      sendJson(response, 200, createCharacterProgressionRecord(pathParts[2], body));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'knowledge') {
      sendJson(response, 200, createKnownFact(pathParts[2], body));
      return;
    }

    if (pathParts.length === 5 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'knowledge') {
      sendJson(response, 200, updateKnownFact(pathParts[2], pathParts[4], body));
      return;
    }

    if (
      pathParts.length === 6
      && pathParts[0] === 'api'
      && pathParts[1] === 'campaigns'
      && pathParts[3] === 'attention'
      && pathParts[5] === 'acknowledge'
    ) {
      sendJson(response, 200, acknowledgeAttentionItem(pathParts[2], decodeURIComponent(pathParts[4]), body));
      return;
    }

    if (pathParts.length === 4 && pathParts[0] === 'api' && pathParts[1] === 'campaigns' && pathParts[3] === 'export') {
      sendJson(response, 200, exportCampaign(pathParts[2]));
      return;
    }

    if (!['/api/storyteller', '/api/summary'].includes(url.pathname)) {
      sendJson(response, 404, { error: 'Not found.' });
      return;
    }

    const model = validateProviderModel(body.provider, body.model);

    const prompt = url.pathname === '/api/storyteller'
      ? body.prompt
      : buildSummaryPrompt(body.playerMessage, body.storytellerReply);

    if (!prompt || typeof prompt !== 'string') {
      throw new Error('A prompt is required.');
    }

    if (prompt.length > promptLimitChars) throw new RequestValidationError(`Prompt must be ${promptLimitChars.toLocaleString()} characters or fewer.`, 'prompt_too_long');
    const text = await generateText(body.provider, prompt, { model });
    sendJson(response, 200, { text, provider: body.provider, model });
  } catch (error) {
    const normalizedError = normalizeHttpError(error?.name === 'AbortError' ? new TurnCancelledError() : error);
    if (activeTurnExecution) {
      finishTurnExecution(
        activeTurnExecution,
        normalizedError instanceof TurnCancelledError ? 'cancelled' : 'failed',
        normalizedError,
      );
    }
    if (!isInterruptedError(normalizedError) && normalizedError.statusCode >= 500) console.error(normalizedError);
    sendJson(response, normalizedError.statusCode || 500, {
      error: normalizedError.message || 'Model request failed.',
      code: normalizedError.code || 'request_failed',
      category: normalizedError.category || 'server',
      requestId: activeTurnExecution?.requestId || response[IDEMPOTENCY_CONTEXT]?.requestId || null,
      retryable: normalizedError.retryable === true,
    });
  }
});

server.listen(port, '127.0.0.1', () => {
  const address = server.address();
  const activePort = typeof address === 'object' && address ? address.port : port;
  console.log(`Storyteller API listening on http://localhost:${activePort}`);
});

export { server };
