import {
  vampireTheMasquerade5e,
  VAMPIRE_THE_MASQUERADE_5TH_ID,
} from './vampireTheMasquerade5e.js';
import {
  genericD20FantasyTest,
  GENERIC_D20_FANTASY_TEST_ID,
} from './genericD20FantasyTest.js';

export const DEFAULT_GAME_SYSTEM_ID = VAMPIRE_THE_MASQUERADE_5TH_ID;

const requiredFunctionPaths = [
  ['dice', 'resolveRoll'],
  ['dice', 'deriveHungerDice'],
  ['rouse', 'resolveCheck'],
  ['conditions', 'derive'],
  ['conditions', 'applyPoolModifiers'],
  ['resources', 'stateFromRow'],
  ['resources', 'limitsFromMetadata'],
  ['resources', 'clampCharacterResources'],
  ['resources', 'normalizeCharacterStateUpdate'],
  ['resources', 'normalizeMoralConsequenceUpdate'],
  ['resources', 'normalizeFeedingUpdate'],
  ['resources', 'sanitizeAcceptedUpdatesForFeeding'],
  ['resources', 'applyCharacterStateDelta'],
  ['resources', 'applyRouseResult'],
  ['resources', 'applyFeeding'],
  ['resources', 'applyMoralConsequence'],
  ['resources', 'formatFeedingSummary'],
  ['resources', 'formatRouseSummary'],
  ['recovery', 'options'],
  ['recovery', 'apply'],
  ['damage', 'prepare'],
  ['damage', 'apply'],
  ['sheet', 'normalizeActivationName'],
  ['sheet', 'findActivationInMetadata'],
  ['sheet', 'findActivationInSummary'],
  ['sheet', 'activationRouseNarration'],
  ['sheet', 'activationRollNarration'],
  ['sheet', 'activationResolutionContext'],
  ['sheet', 'maxDisciplineLevels'],
  ['director', 'buildResolvedMechanicInstruction'],
  ['director', 'responseKindGuidance'],
  ['director', 'rules'],
  ['semantic', 'validateDirectorForPlayerIntent'],
  ['semantic', 'validateDirectorForPostRollIntent'],
  ['semantic', 'fallbackRollForSemanticIntent'],
  ['semantic', 'fallbackRollForPlayerIntent'],
  ['semantic', 'sanitizeDirectorForSemanticError'],
  ['semantic', 'forceFailedDrainingOutcome'],
];

function valueAtPath(value, path) {
  return path.reduce((current, key) => current?.[key], value);
}

function validateGameSystem(system) {
  if (!system || typeof system !== 'object') throw new Error('Game system package must be an object.');
  for (const field of ['id', 'label', 'defaultPlayerCharacter']) {
    if (typeof system[field] !== 'string' || !system[field].trim()) {
      throw new Error(`Game system package is missing required string field: ${field}.`);
    }
  }
  if (!Array.isArray(system.aliases)) throw new Error(`Game system ${system.id} aliases must be an array.`);
  if (!system.ui || typeof system.ui !== 'object') throw new Error(`Game system ${system.id} must define ui metadata.`);
  if (!Array.isArray(system.sheet?.powerCollections)) throw new Error(`Game system ${system.id} sheet.powerCollections must be an array.`);
  for (const path of requiredFunctionPaths) {
    if (typeof valueAtPath(system, path) !== 'function') {
      throw new Error(`Game system ${system.id} is missing required function: ${path.join('.')}.`);
    }
  }
  return system;
}

function registerGameSystem(registry, system) {
  const validated = validateGameSystem(system);
  for (const key of [validated.id, ...validated.aliases]) {
    if (registry.has(key)) throw new Error(`Duplicate game system id or alias: ${key}.`);
    registry.set(key, validated);
  }
  return registry;
}

const systems = [
  vampireTheMasquerade5e,
  genericD20FantasyTest,
].reduce(registerGameSystem, new Map());

export function getGameSystem(id = DEFAULT_GAME_SYSTEM_ID) {
  return systems.get(id || DEFAULT_GAME_SYSTEM_ID) || systems.get(DEFAULT_GAME_SYSTEM_ID);
}

export function listGameSystems() {
  return [...new Set(systems.values())].map(system => ({
    id: system.id,
    label: system.label,
    aliases: system.aliases,
    defaultPlayerCharacter: system.defaultPlayerCharacter,
    ui: system.ui || {},
    resources: {
      hunger: system.resources?.hunger || null,
      stains: system.resources?.stains || null,
      humanity: system.resources?.humanity || null,
      healthFallbackMax: system.resources?.healthFallbackMax || null,
      willpowerFallbackMax: system.resources?.willpowerFallbackMax || null,
    },
    sheet: {
      powerCollections: system.sheet?.powerCollections || [],
    },
    conditions: system.conditions?.definitions || [],
    damage: system.damage?.configuration || {},
    beast: system.beast?.configuration || null,
    conflict: system.conflict?.configuration || null,
    capabilities: {
      physicalDice: Boolean(system.dice?.resolveRoll),
      rouseChecks: Boolean(system.rouse?.resolveCheck),
      sheetActivations: Boolean(system.sheet?.findActivationInMetadata),
      semanticGuardrails: Boolean(system.semantic),
      conditions: Boolean(system.conditions?.applyPoolModifiers),
      recovery: Boolean(system.recovery?.options({ resources: {}, traits: [] })?.length),
      damage: Boolean(system.damage?.prepare && system.damage?.apply),
      beastTriggers: Boolean(system.beast?.prepareTrigger),
      conflicts: Boolean(system.conflict?.prepare && system.conflict?.resolveOpposed),
    },
  }));
}

export {
  vampireTheMasquerade5e,
  VAMPIRE_THE_MASQUERADE_5TH_ID,
  genericD20FantasyTest,
  GENERIC_D20_FANTASY_TEST_ID,
};
