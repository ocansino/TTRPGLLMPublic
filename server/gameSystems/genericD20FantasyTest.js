import { applyAllPoolModifiers } from './conditionRules.js';

export const GENERIC_D20_FANTASY_TEST_ID = 'generic-d20-fantasy-test';

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function normalizeDelta(value, limit) {
  const delta = value === undefined || value === null ? 0 : Number(value);
  return Number.isInteger(delta) && Math.abs(delta) <= limit ? delta : null;
}

function stateFromRow(row) {
  return {
    hunger: row?.hunger ?? 0,
    superficialHealth: row?.superficial_health ?? 0,
    aggravatedHealth: row?.aggravated_health ?? 0,
    superficialWillpower: row?.superficial_willpower ?? 0,
    aggravatedWillpower: row?.aggravated_willpower ?? 0,
  };
}

function limitsFromMetadata(metadata = {}) {
  return {
    maxHealth: Number.isInteger(metadata.maxHealth) && metadata.maxHealth > 0 ? metadata.maxHealth : 20,
    maxWillpower: Number.isInteger(metadata.maxWillpower) && metadata.maxWillpower > 0 ? metadata.maxWillpower : 10,
  };
}

function clampResources(resources, limits = {}) {
  const maxHealth = limits.maxHealth || 20;
  const maxWillpower = limits.maxWillpower || 10;
  return {
    hunger: clamp(resources.hunger ?? 0, 0, 6),
    superficialHealth: clamp(resources.superficialHealth ?? 0, 0, maxHealth),
    aggravatedHealth: clamp(resources.aggravatedHealth ?? 0, 0, maxHealth),
    superficialWillpower: clamp(resources.superficialWillpower ?? 0, 0, maxWillpower),
    aggravatedWillpower: clamp(resources.aggravatedWillpower ?? 0, 0, maxWillpower),
  };
}

function prepareDamage(input = {}) {
  const tracker = input.tracker === 'willpower' ? 'willpower' : input.tracker === 'health' ? 'health' : '';
  const damageType = input.damageType === 'aggravated' ? 'aggravated' : input.damageType === 'superficial' ? 'superficial' : '';
  const rawDamage = Number(input.amount ?? input.rawDamage);
  if (!tracker || !damageType || !Number.isInteger(rawDamage) || rawDamage < 1 || rawDamage > 20) {
    throw new Error('Damage requires a valid tracker, type, and amount from 1 to 20.');
  }
  return { tracker, damageType, rawDamage, markedDamage: rawDamage, halveSuperficial: false };
}

function applyDamage(before, prepared, limits = {}) {
  const max = prepared.tracker === 'health' ? Number(limits.maxHealth || 20) : Number(limits.maxWillpower || 10);
  const superficialKey = prepared.tracker === 'health' ? 'superficialHealth' : 'superficialWillpower';
  const aggravatedKey = prepared.tracker === 'health' ? 'aggravatedHealth' : 'aggravatedWillpower';
  const occupied = Number(before[superficialKey] || 0) + Number(before[aggravatedKey] || 0);
  const markedInEmptyBoxes = Math.min(prepared.markedDamage, Math.max(0, max - occupied));
  const targetKey = prepared.damageType === 'superficial' ? superficialKey : aggravatedKey;
  const after = clampResources({ ...before, [targetKey]: Number(before[targetKey] || 0) + markedInEmptyBoxes }, limits);
  return {
    ...prepared,
    max,
    markedInEmptyBoxes,
    convertedToAggravated: 0,
    overflow: prepared.markedDamage - markedInEmptyBoxes,
    impairedBefore: occupied >= max,
    impairedAfter: after[superficialKey] + after[aggravatedKey] >= max,
    aggravatedTrackFull: after[aggravatedKey] >= max,
    before,
    after,
  };
}

function recoveryOptions() {
  return [];
}

function applyRecovery() {
  throw new Error('This game system does not define recovery procedures.');
}

function resolveRoll({ normalDice = [], difficulty = null } = {}) {
  const d20 = Number(normalDice[0] ?? 10);
  const modifier = Number(normalDice[1] ?? 0);
  const total = d20 + modifier;
  const dc = Number.isInteger(difficulty) ? difficulty : 10;
  return {
    kind: 'd20_roll',
    d20,
    modifier,
    total,
    difficulty: dc,
    successes: total >= dc ? 1 : 0,
    margin: total - dc,
    outcome: total >= dc ? 'success' : 'failure',
    success: total >= dc,
    criticalSuccess: d20 === 20,
    criticalFailure: d20 === 1,
    messyCritical: false,
    bestialFailure: false,
  };
}

function deriveHungerDice(totalDice) {
  return {
    normalDice: Math.max(1, Number(totalDice) || 1),
    hungerDice: 0,
  };
}

function resolveFocusCheck({ die } = {}) {
  const value = Number(die);
  const success = Number.isInteger(value) && value >= 10;
  return {
    kind: 'focus_check',
    die: value,
    success,
    outcome: success ? 'success' : 'failure',
    hungerDelta: 0,
  };
}

function normalizeCharacterStateUpdate(proposal, { actorRef, visibility = 'player' } = {}) {
  const strainDelta = normalizeDelta(proposal.hungerDelta, 6);
  const healthDelta = normalizeDelta(proposal.superficialHealthDelta, 20);
  const woundDelta = normalizeDelta(proposal.aggravatedHealthDelta, 20);
  const resolveDelta = normalizeDelta(proposal.superficialWillpowerDelta, 10);
  const fatigueDelta = normalizeDelta(proposal.aggravatedWillpowerDelta, 10);
  const reason = String(proposal.reason || '').trim().slice(0, 500);
  const deltas = [strainDelta, healthDelta, woundDelta, resolveDelta, fatigueDelta];
  if (!actorRef || deltas.some(delta => delta === null) || deltas.every(delta => delta === 0) || reason.length < 3) {
    return { rejected: { type: 'character_state', reason: 'Character state update requires a known actor, at least one valid resource delta, and a reason.' } };
  }
  return {
    accepted: {
      type: 'character_state',
      actorRef,
      actor: actorRef.name,
      hungerDelta: strainDelta,
      superficialHealthDelta: healthDelta,
      aggravatedHealthDelta: woundDelta,
      superficialWillpowerDelta: resolveDelta,
      aggravatedWillpowerDelta: fatigueDelta,
      reason,
      visibility,
    },
  };
}

function normalizeMoralConsequenceUpdate() {
  return { rejected: { type: 'moral_consequence', reason: 'This test package does not implement moral consequence resources.' } };
}

function normalizeFeedingUpdate() {
  return { rejected: { type: 'feeding', reason: 'This test package does not implement feeding updates.' } };
}

function sanitizeAcceptedUpdatesForFeeding(accepted, rejected) {
  return { accepted, rejected };
}

function applyCharacterStateDelta(before, update, limits) {
  return clampResources({
    hunger: before.hunger + update.hungerDelta,
    superficialHealth: before.superficialHealth + update.superficialHealthDelta,
    aggravatedHealth: before.aggravatedHealth + update.aggravatedHealthDelta,
    superficialWillpower: before.superficialWillpower + update.superficialWillpowerDelta,
    aggravatedWillpower: before.aggravatedWillpower + update.aggravatedWillpowerDelta,
  }, limits);
}

function applyFocusResult(before, result, limits) {
  return clampResources(before, limits);
}

function applyFeeding(before) {
  return before;
}

function applyMoralConsequence(beforeMetadata) {
  return { before: {}, after: beforeMetadata || {} };
}

function normalizeActivationName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function noActivation() {
  return null;
}

function emptyDisciplineLevels() {
  return [];
}

function buildResolvedMechanicInstruction(rollResult) {
  if (!rollResult) return '';
  if (rollResult.kind === 'd20_roll') {
    return `\nA d20-style roll has already been resolved. Result JSON: ${JSON.stringify(rollResult)}\nResolve the fiction from this result. Do not request the same roll again.`;
  }
  return `\nA generic test-package mechanic has already resolved. Result JSON: ${JSON.stringify(rollResult)}\nContinue from this result.`;
}

function responseKindGuidance() {
  return `3. Do not use "rouse_check_required" for this generic d20 test package unless the player explicitly asks for a manual Focus check. Prefer "roll_required" for uncertain adventuring actions.`;
}

function rules() {
  return `- This campaign is using the Generic d20 Fantasy Test package, a tiny package used to prove game-system selection.
- For risky physical, social, or knowledge actions, request a player-owned d20-style roll with a clear label, poolDescription, and difficulty/DC.
- Do not use Vampire-specific concepts such as Hunger, Rouse checks, the Beast, Masquerade, Stains, or Humanity unless the chronicle lore explicitly introduces them as setting fiction.
- Use character_state only for generic Strain, Health, Wounds, Resolve, or Fatigue changes.`;
}

function validateDirectorForPlayerIntent() {
  return null;
}

function validateDirectorForPostRollIntent() {
  return null;
}

function fallbackRollForSemanticIntent() {
  return null;
}

function fallbackRollForPlayerIntent() {
  return null;
}

function sanitizeDirectorForSemanticError() {
  return null;
}

function forceFailedDrainingOutcome(director) {
  return director;
}

export const genericD20FantasyTest = {
  id: GENERIC_D20_FANTASY_TEST_ID,
  label: 'Generic d20 Fantasy Test',
  aliases: ['generic-d20', 'd20-test', 'fantasy-test'],
  defaultPlayerCharacter: 'Hero',
  ui: {
    chronicleTitle: 'Fantasy Test Chronicle',
    resourceNoticeHeading: 'Resources',
    dice: {
      normalDiceLabel: 'd20 dice',
      hungerDiceLabel: 'special dice',
      hungerConversionLabel: 'Special rules convert',
    },
    checks: {
      rouse: {
        label: 'Focus check',
        shortLabel: 'Focus',
        dieLabel: 'Focus die',
        manualTitle: 'Manual Focus check',
        manualDescription: 'Use this only when the table calls for a simple generic focus check.',
      },
    },
    resources: {
      hunger: { label: 'Strain', shortLabel: 'Strain', min: 0, max: 6, tone: 'amber' },
      health: { label: 'Health / Wounds', shortLabel: 'Health', superficialLabel: 'Health', aggravatedLabel: 'Wounds', superficialSuffix: 'H', aggravatedSuffix: 'W' },
      willpower: { label: 'Resolve / Fatigue', shortLabel: 'Resolve', superficialLabel: 'Resolve', aggravatedLabel: 'Fatigue', superficialSuffix: 'R', aggravatedSuffix: 'F' },
      humanity: { label: 'Renown', shortLabel: 'Renown', min: 0, max: 10 },
      stains: { label: 'Complications', shortLabel: 'Complications', min: 0, max: 10 },
      experience: { label: 'Experience', shortLabel: 'XP', min: 0, max: 999 },
    },
  },
  dice: {
    resolveRoll,
    deriveHungerDice,
  },
  rouse: {
    resolveCheck: resolveFocusCheck,
  },
  conditions: {
    definitions: [],
    derive: () => [],
    applyPoolModifiers: applyAllPoolModifiers,
  },
  resources: {
    hunger: { min: 0, max: 6, defaultPlayerValue: 0, defaultNpcValue: 0 },
    healthFallbackMax: 20,
    willpowerFallbackMax: 10,
    stains: { min: 0, max: 10 },
    humanity: { min: 0, max: 10 },
    stateFromRow,
    limitsFromMetadata,
    clampCharacterResources: clampResources,
    normalizeResourceDelta: normalizeDelta,
    normalizeCharacterStateUpdate,
    normalizeMoralConsequenceUpdate,
    normalizeFeedingUpdate,
    sanitizeAcceptedUpdatesForFeeding,
    applyCharacterStateDelta,
    applyRouseResult: applyFocusResult,
    applyFeeding,
    applyMoralConsequence,
    formatFeedingSummary: () => 'Generic d20 test package does not implement feeding.',
    formatRouseSummary: (actorName, result) => `${actorName}: Focus check ${result.success ? 'succeeded' : 'failed'}.`,
  },
  recovery: {
    options: recoveryOptions,
    apply: applyRecovery,
  },
  damage: {
    configuration: {
      superficialHalving: false,
      overflowConvertsToAggravated: false,
    },
    prepare: prepareDamage,
    apply: applyDamage,
  },
  conflict: {
    configuration: {
      types: [
        { key: 'physical', label: 'Physical conflict', defaultTracker: 'health' },
        { key: 'social', label: 'Social conflict', defaultTracker: 'willpower' },
        { key: 'other', label: 'Other opposed conflict', defaultTracker: 'willpower' },
      ],
      initiative: { traits: ['Dexterity', 'Awareness'], label: 'Dexterity + Awareness' },
      recommendedRounds: 4,
      maxParticipants: 12,
    },
    prepare(input = {}) {
      const type = ['physical', 'social', 'other'].includes(input.type) ? input.type : '';
      const title = String(input.title || '').trim().slice(0, 120);
      const stakes = String(input.stakes || '').trim().slice(0, 500);
      if (!type || title.length < 3 || stakes.length < 3) throw new Error('Conflict requires a supported type, title, and concrete stakes.');
      return { title, type, stakes, defaultTracker: type === 'physical' ? 'health' : 'willpower', recommendedRounds: 4 };
    },
    resolveOpposed(input = {}) {
      const actorSuccesses = Number(input.actorResult?.successes);
      const targetSuccesses = Number(input.targetResult?.successes);
      if (!Number.isInteger(actorSuccesses) || !Number.isInteger(targetSuccesses)) throw new Error('Opposed conflict requires two success totals.');
      const margin = Math.abs(actorSuccesses - targetSuccesses);
      const mutual = input.mutual !== false;
      if (actorSuccesses > targetSuccesses) return { result: 'actor_win', winnerSide: 'actor', margin, damageSuggestions: [{ recipientSide: 'target', sourceSide: 'actor', rawDamage: margin + Math.max(0, Number(input.actorBonus) || 0) }] };
      if (targetSuccesses > actorSuccesses) return { result: 'target_win', winnerSide: 'target', margin, damageSuggestions: mutual ? [{ recipientSide: 'actor', sourceSide: 'target', rawDamage: margin + Math.max(0, Number(input.targetBonus) || 0) }] : [] };
      return { result: 'tie', winnerSide: null, margin: 0, damageSuggestions: [] };
    },
  },
  sheet: {
    powerCollections: [],
    normalizeActivationName,
    findActivationInMetadata: noActivation,
    findActivationInSummary: noActivation,
    activationRouseNarration: () => 'This test package does not implement sheet activation costs.',
    activationRollNarration: () => 'This test package does not implement sheet activation rolls.',
    activationResolutionContext: (activation, result) => result,
    maxDisciplineLevels: emptyDisciplineLevels,
  },
  director: {
    buildResolvedMechanicInstruction,
    responseKindGuidance,
    rules,
  },
  semantic: {
    validateDirectorForPlayerIntent,
    validateDirectorForPostRollIntent,
    fallbackRollForSemanticIntent,
    fallbackRollForPlayerIntent,
    sanitizeDirectorForSemanticError,
    forceFailedDrainingOutcome,
  },
};
