import { resolveRouseCheck, resolveV5Roll } from '../v5Rules.js';
import { applyScopedPoolModifiers } from './conditionRules.js';

export const VAMPIRE_THE_MASQUERADE_5TH_ID = 'vampire-the-masquerade-5th';

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function compactString(value, max = 500) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
}

function normalizeActorName(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function deriveHungerDice(totalDice, hunger) {
  const dice = Number.isInteger(totalDice) ? totalDice : 0;
  const hungerDice = Math.min(clamp(Number(hunger) || 0, 0, 5), dice);
  return {
    normalDice: dice - hungerDice,
    hungerDice,
  };
}

const physicalAttributes = new Set(['strength', 'dexterity', 'stamina']);
const socialAttributes = new Set(['charisma', 'manipulation', 'composure']);
const mentalAttributes = new Set(['intelligence', 'wits', 'resolve']);

function v5PoolDomain(poolDescription = '') {
  const firstTrait = String(poolDescription)
    .split('+')[0]
    .replace(/\([^)]*\)/g, '')
    .trim()
    .toLowerCase();
  if (physicalAttributes.has(firstTrait)) return 'physical';
  if (socialAttributes.has(firstTrait)) return 'social';
  if (mentalAttributes.has(firstTrait)) return 'mental';
  return 'all';
}

const conditionDefinitions = [
  {
    key: 'impaired-health',
    name: 'Impaired: Health',
    kind: 'condition',
    description: 'The Health tracker is full. Physical pools suffer a two-die penalty until damage is cleared.',
    systemManaged: true,
    defaultDurationKind: 'derived',
    defaultModifiers: [{ scope: 'physical', value: -2, reason: 'Health tracker is full.' }],
  },
  {
    key: 'impaired-willpower',
    name: 'Impaired: Willpower',
    kind: 'condition',
    description: 'The Willpower tracker is full. Social and mental pools suffer a two-die penalty until damage is cleared.',
    systemManaged: true,
    defaultDurationKind: 'derived',
    defaultModifiers: [
      { scope: 'social', value: -2, reason: 'Willpower tracker is full.' },
      { scope: 'mental', value: -2, reason: 'Willpower tracker is full.' },
    ],
  },
  {
    key: 'restrained',
    name: 'Restrained',
    kind: 'condition',
    description: 'Movement or action is constrained until the restraint is escaped or removed.',
    systemManaged: false,
    defaultDurationKind: 'manual',
    defaultModifiers: [],
  },
  {
    key: 'dazed',
    name: 'Dazed',
    kind: 'temporary_effect',
    description: 'A short-lived table ruling that can modify the next relevant roll.',
    systemManaged: false,
    defaultDurationKind: 'uses',
    defaultUses: 1,
    defaultModifiers: [],
  },
  {
    key: 'exposed',
    name: 'Exposed',
    kind: 'temporary_effect',
    description: 'A short-lived vulnerability whose exact modifier is set by the Storyteller.',
    systemManaged: false,
    defaultDurationKind: 'uses',
    defaultUses: 1,
    defaultModifiers: [],
  },
  {
    key: 'beast-compulsion-hunger',
    name: 'Compulsion: Hunger',
    kind: 'condition',
    description: 'The Beast fixes on feeding. The character must work toward slaking Hunger until the Compulsion is fulfilled or the Storyteller ends it.',
    systemManaged: true,
    defaultDurationKind: 'manual',
    defaultModifiers: [],
  },
  {
    key: 'beast-compulsion-dominance',
    name: 'Compulsion: Dominance',
    kind: 'condition',
    description: 'The Beast demands control. The character must establish superiority before the Compulsion can end.',
    systemManaged: true,
    defaultDurationKind: 'manual',
    defaultModifiers: [],
  },
  {
    key: 'beast-compulsion-harm',
    name: 'Compulsion: Harm',
    kind: 'condition',
    description: 'The Beast demands suffering. The character is driven to cause harm until the Compulsion is fulfilled or the Storyteller ends it.',
    systemManaged: true,
    defaultDurationKind: 'manual',
    defaultModifiers: [],
  },
  {
    key: 'beast-compulsion-paranoia',
    name: 'Compulsion: Paranoia',
    kind: 'condition',
    description: 'The Beast sees danger everywhere. Trust and exposure become immediate threats until the Compulsion is resolved.',
    systemManaged: true,
    defaultDurationKind: 'manual',
    defaultModifiers: [],
  },
  {
    key: 'beast-compulsion-clan',
    name: 'Clan Compulsion',
    kind: 'condition',
    description: 'The character manifests their clan Compulsion as confirmed by the Storyteller.',
    systemManaged: true,
    defaultDurationKind: 'manual',
    defaultModifiers: [],
  },
  {
    key: 'beast-frenzy',
    name: 'Frenzy',
    kind: 'condition',
    description: 'The Beast has overwhelmed conscious restraint. The frenzy type and immediate drive govern the character until the Storyteller confirms it ends.',
    systemManaged: true,
    defaultDurationKind: 'manual',
    defaultModifiers: [],
  },
];

const beastConfiguration = {
  triggerCategories: [
    { key: 'messy_critical', label: 'Messy critical', beastKind: 'compulsion' },
    { key: 'bestial_failure', label: 'Bestial failure', beastKind: 'compulsion' },
    { key: 'high_hunger', label: 'High Hunger', beastKind: 'compulsion' },
    { key: 'hunger_frenzy', label: 'Hunger frenzy', beastKind: 'frenzy' },
    { key: 'fury_frenzy', label: 'Fury frenzy', beastKind: 'frenzy' },
    { key: 'terror_frenzy', label: 'Terror frenzy', beastKind: 'frenzy' },
    { key: 'other', label: 'Other concrete trigger', beastKind: 'either' },
  ],
  compulsions: [
    { key: 'hunger', label: 'Hunger', definitionKey: 'beast-compulsion-hunger', endCondition: 'The character slakes at least one Hunger.' },
    { key: 'dominance', label: 'Dominance', definitionKey: 'beast-compulsion-dominance', endCondition: 'The character establishes superiority in the current conflict.' },
    { key: 'harm', label: 'Harm', definitionKey: 'beast-compulsion-harm', endCondition: 'The character causes meaningful harm or the Storyteller ends the drive.' },
    { key: 'paranoia', label: 'Paranoia', definitionKey: 'beast-compulsion-paranoia', endCondition: 'The immediate perceived threat passes or the Storyteller ends the state.' },
    { key: 'clan', label: 'Clan Compulsion', definitionKey: 'beast-compulsion-clan', endCondition: 'The clan-specific drive is fulfilled as confirmed by the Storyteller.' },
  ],
  frenzyTypes: [
    { key: 'hunger', label: 'Hunger frenzy', drive: 'Feed from the nearest viable source.' },
    { key: 'fury', label: 'Fury frenzy', drive: 'Destroy or overpower the source of provocation.' },
    { key: 'terror', label: 'Terror frenzy', drive: 'Escape the source of supernatural fear.' },
  ],
};

const conflictConfiguration = {
  types: [
    { key: 'physical', label: 'Physical conflict', defaultTracker: 'health' },
    { key: 'social', label: 'Social conflict', defaultTracker: 'willpower' },
    { key: 'mental', label: 'Mental conflict', defaultTracker: 'willpower' },
    { key: 'other', label: 'Other opposed conflict', defaultTracker: 'willpower' },
  ],
  initiative: {
    traits: ['Composure', 'Awareness'],
    label: 'Composure + Awareness',
    description: 'A fixed rating, not a roll. The Storyteller can override it for the fiction.',
  },
  recommendedRounds: 3,
  maxParticipants: 12,
};

function prepareConflict(input = {}) {
  const type = conflictConfiguration.types.find(item => item.key === input.type);
  const title = compactString(input.title, 120);
  const stakes = compactString(input.stakes, 500);
  if (!type || title.length < 3 || stakes.length < 3) {
    throw new Error('Conflict requires a supported type, title, and concrete stakes.');
  }
  return {
    title,
    type: type.key,
    stakes,
    defaultTracker: type.defaultTracker,
    recommendedRounds: conflictConfiguration.recommendedRounds,
  };
}

function resolveOpposedConflict(input = {}) {
  const actorSuccesses = Number(input.actorResult?.successes);
  const targetSuccesses = Number(input.targetResult?.successes);
  const actorBonus = clamp(Number(input.actorBonus) || 0, 0, 10);
  const targetBonus = clamp(Number(input.targetBonus) || 0, 0, 10);
  const mutual = input.mutual !== false;
  if (!Number.isInteger(actorSuccesses) || !Number.isInteger(targetSuccesses) || actorSuccesses < 0 || targetSuccesses < 0) {
    throw new Error('Opposed conflict resolution requires a success total from both sides.');
  }
  if (actorSuccesses > targetSuccesses) {
    const margin = actorSuccesses - targetSuccesses;
    return {
      result: 'actor_win',
      winnerSide: 'actor',
      margin,
      damageSuggestions: [{ recipientSide: 'target', sourceSide: 'actor', rawDamage: margin + actorBonus }],
    };
  }
  if (targetSuccesses > actorSuccesses) {
    const margin = targetSuccesses - actorSuccesses;
    return {
      result: 'target_win',
      winnerSide: 'target',
      margin,
      damageSuggestions: mutual
        ? [{ recipientSide: 'actor', sourceSide: 'target', rawDamage: margin + targetBonus }]
        : [],
    };
  }
  return {
    result: 'tie',
    winnerSide: null,
    margin: 0,
    damageSuggestions: mutual
      ? [
        { recipientSide: 'target', sourceSide: 'actor', rawDamage: 1 + actorBonus },
        { recipientSide: 'actor', sourceSide: 'target', rawDamage: 1 + targetBonus },
      ]
      : [],
  };
}

function prepareBeastTrigger(input = {}, { limits = {}, metadata = {} } = {}) {
  const beastKind = input.beastKind === 'frenzy' ? 'frenzy' : input.beastKind === 'compulsion' ? 'compulsion' : '';
  const category = beastConfiguration.triggerCategories.find(item => item.key === input.triggerCategory);
  const source = compactString(input.source || input.reason, 500);
  if (!beastKind || !category || !source || (category.beastKind !== 'either' && category.beastKind !== beastKind)) {
    throw new Error('Beast trigger requires a compatible Compulsion or frenzy category and a concrete source.');
  }
  if (beastKind === 'compulsion') {
    const compulsionKey = beastConfiguration.compulsions.some(item => item.key === input.compulsionKey)
      ? input.compulsionKey
      : 'hunger';
    return { beastKind, triggerCategory: category.key, source, compulsionKey };
  }
  const frenzyType = beastConfiguration.frenzyTypes.some(item => item.key === input.frenzyType)
    ? input.frenzyType
    : category.key === 'terror_frenzy' ? 'terror' : category.key === 'fury_frenzy' ? 'fury' : 'hunger';
  const difficulty = Number(input.difficulty ?? 2);
  const humanity = clamp(Number(metadata.humanity ?? 7), 0, 10);
  const suggestedPool = clamp(Number(limits.maxWillpower || 1) + Math.floor(humanity / 3), 1, 20);
  const poolDice = input.poolDice === undefined || input.poolDice === null || input.poolDice === ''
    ? suggestedPool
    : Number(input.poolDice);
  if (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 5 || !Number.isInteger(poolDice) || poolDice < 1 || poolDice > 20) {
    throw new Error('Frenzy resistance requires a difficulty from 1 to 5 and a pool from 1 to 20 dice.');
  }
  return {
    beastKind,
    triggerCategory: category.key,
    source,
    frenzyType,
    difficulty,
    poolDice,
    suggestedPool,
    poolDescription: `Willpower + one-third Humanity (${limits.maxWillpower || 1} + ${Math.floor(humanity / 3)})`,
  };
}

function deriveConditions(resources = {}, limits = {}) {
  const healthDamage = Number(resources.superficialHealth || 0) + Number(resources.aggravatedHealth || 0);
  const willpowerDamage = Number(resources.superficialWillpower || 0) + Number(resources.aggravatedWillpower || 0);
  return [
    ...(healthDamage >= Number(limits.maxHealth || 20) ? [{
      definitionKey: 'impaired-health',
      source: 'Health tracker filled',
    }] : []),
    ...(willpowerDamage >= Number(limits.maxWillpower || 20) ? [{
      definitionKey: 'impaired-willpower',
      source: 'Willpower tracker filled',
    }] : []),
  ];
}

function applyConditionPoolModifiers(input = {}) {
  return applyScopedPoolModifiers({
    ...input,
    resolveDomain: v5PoolDomain,
  });
}

function normalizeResourceDelta(value, limit) {
  const delta = value === undefined || value === null ? 0 : Number(value);
  return Number.isInteger(delta) && Math.abs(delta) <= limit ? delta : null;
}

function impliesDrainingFeed(...values) {
  const text = values.map(value => String(value || '').toLowerCase()).join(' ');
  return /\b(drain|drained|draining|dry|kill|killed|killing|death|dead|dying|death's door|take it all|take all|bleed out|beast takes over|beast take over|kept drinking|keep drinking|past restraint|extended drink|last mouthful|no pulse|heart stops|lethal feed|lethal feeding)\b/.test(text);
}

function resourceStateFromRow(row, entityType) {
  return {
    hunger: row?.hunger ?? (entityType === 'player-character' ? 1 : 0),
    superficialHealth: row?.superficial_health ?? 0,
    aggravatedHealth: row?.aggravated_health ?? 0,
    superficialWillpower: row?.superficial_willpower ?? 0,
    aggravatedWillpower: row?.aggravated_willpower ?? 0,
  };
}

function resourceLimitsFromMetadata(metadata = {}, traits = []) {
  const traitValues = new Map((Array.isArray(traits) ? traits : []).map(trait => [
    String(trait?.name || '').trim().toLowerCase(),
    Number(trait?.value || 0),
  ]));
  const stamina = traitValues.get('stamina');
  const composure = traitValues.get('composure');
  const resolve = traitValues.get('resolve');
  return {
    maxHealth: Number.isInteger(metadata.maxHealth) && metadata.maxHealth > 0
      ? metadata.maxHealth
      : Number.isInteger(stamina) && stamina > 0 ? stamina + 3 : 20,
    maxWillpower: Number.isInteger(metadata.maxWillpower) && metadata.maxWillpower > 0
      ? metadata.maxWillpower
      : Number.isInteger(composure) && Number.isInteger(resolve) && composure + resolve > 0
        ? composure + resolve
        : 20,
  };
}

function clampDamagePair(superficial, aggravated, max) {
  const aggravatedClamped = clamp(aggravated, 0, max);
  const superficialClamped = clamp(superficial, 0, Math.max(0, max - aggravatedClamped));
  return {
    superficial: superficialClamped,
    aggravated: aggravatedClamped,
  };
}

function clampCharacterResources(resources, limits = {}) {
  const maxHealth = Number.isInteger(limits.maxHealth) && limits.maxHealth > 0 ? limits.maxHealth : 20;
  const maxWillpower = Number.isInteger(limits.maxWillpower) && limits.maxWillpower > 0 ? limits.maxWillpower : 20;
  const health = clampDamagePair(resources.superficialHealth, resources.aggravatedHealth, maxHealth);
  const willpower = clampDamagePair(resources.superficialWillpower, resources.aggravatedWillpower, maxWillpower);
  return {
    hunger: clamp(resources.hunger, 0, 5),
    superficialHealth: health.superficial,
    aggravatedHealth: health.aggravated,
    superficialWillpower: willpower.superficial,
    aggravatedWillpower: willpower.aggravated,
  };
}

function prepareDamage(input = {}) {
  const tracker = input.tracker === 'willpower' ? 'willpower' : input.tracker === 'health' ? 'health' : '';
  const damageType = input.damageType === 'aggravated' ? 'aggravated' : input.damageType === 'superficial' ? 'superficial' : '';
  const rawDamage = Number(input.amount ?? input.rawDamage);
  if (!tracker || !damageType || !Number.isInteger(rawDamage) || rawDamage < 1 || rawDamage > 20) {
    throw new Error('Damage requires a Health or Willpower tracker, superficial or aggravated type, and an amount from 1 to 20.');
  }
  const halveSuperficial = damageType === 'superficial' && input.halveSuperficial !== false;
  return {
    tracker,
    damageType,
    rawDamage,
    halveSuperficial,
    markedDamage: halveSuperficial ? Math.ceil(rawDamage / 2) : rawDamage,
  };
}

function applyDamage(before, prepared, limits = {}) {
  const max = prepared.tracker === 'health'
    ? Number(limits.maxHealth || 20)
    : Number(limits.maxWillpower || 20);
  const superficialKey = prepared.tracker === 'health' ? 'superficialHealth' : 'superficialWillpower';
  const aggravatedKey = prepared.tracker === 'health' ? 'aggravatedHealth' : 'aggravatedWillpower';
  let superficial = Number(before[superficialKey] || 0);
  let aggravated = Number(before[aggravatedKey] || 0);
  const empty = Math.max(0, max - superficial - aggravated);
  const markedInEmptyBoxes = Math.min(prepared.markedDamage, empty);
  if (prepared.damageType === 'superficial') superficial += markedInEmptyBoxes;
  else aggravated += markedInEmptyBoxes;
  const damageWhileImpaired = prepared.markedDamage - markedInEmptyBoxes;
  const convertedToAggravated = Math.min(damageWhileImpaired, superficial);
  superficial -= convertedToAggravated;
  aggravated += convertedToAggravated;
  const overflow = Math.max(0, damageWhileImpaired - convertedToAggravated);
  const after = clampCharacterResources({
    ...before,
    [superficialKey]: superficial,
    [aggravatedKey]: aggravated,
  }, limits);
  return {
    ...prepared,
    max,
    markedInEmptyBoxes,
    convertedToAggravated,
    overflow,
    impairedBefore: Number(before[superficialKey] || 0) + Number(before[aggravatedKey] || 0) >= max,
    impairedAfter: after[superficialKey] + after[aggravatedKey] >= max,
    aggravatedTrackFull: after[aggravatedKey] >= max,
    before,
    after,
  };
}

function damageMendedForBloodPotency(value) {
  const bloodPotency = clamp(Number.isInteger(Number(value)) ? Number(value) : 0, 0, 10);
  if (bloodPotency >= 10) return 5;
  if (bloodPotency >= 8) return 4;
  if (bloodPotency >= 4) return 3;
  if (bloodPotency >= 2) return 2;
  return 1;
}

function recoveryOptions({ resources = {}, traits = [], metadata = {} } = {}) {
  const traitValues = new Map((Array.isArray(traits) ? traits : []).map(trait => [
    String(trait?.name || '').trim().toLowerCase(),
    Number(trait?.value || 0),
  ]));
  const sessionWillpower = Math.max(traitValues.get('composure') || 0, traitValues.get('resolve') || 0);
  return [
    {
      kind: 'superficial_health',
      label: 'Mend superficial Health',
      description: `Once per turn, make one Rouse check to mend up to ${damageMendedForBloodPotency(metadata.bloodPotency)} superficial Health damage at Blood Potency ${Number(metadata.bloodPotency) || 0}.`,
      resource: 'superficialHealth',
      amount: Math.min(resources.superficialHealth || 0, damageMendedForBloodPotency(metadata.bloodPotency)),
      limit: 'action',
      rouseChecks: 1,
      requiresReason: false,
    },
    {
      kind: 'session_willpower',
      label: 'Session Willpower',
      description: 'At the start of a session, recover superficial Willpower up to the higher of Composure or Resolve.',
      resource: 'superficialWillpower',
      amount: Math.min(resources.superficialWillpower || 0, sessionWillpower),
      limit: 'session',
      requiresReason: false,
    },
    {
      kind: 'desire_willpower',
      label: 'Fulfilled Desire',
      description: 'Once per session, the Storyteller may confirm that the character definitively furthered their Desire.',
      resource: 'superficialWillpower',
      amount: Math.min(resources.superficialWillpower || 0, 1),
      limit: 'session',
      requiresReason: true,
    },
    {
      kind: 'ambition_willpower',
      label: 'Furthered Ambition',
      description: 'At the start of a session, the Storyteller may confirm that the character furthered their Ambition.',
      resource: 'aggravatedWillpower',
      amount: Math.min(resources.aggravatedWillpower || 0, 1),
      limit: 'session',
      requiresReason: true,
    },
    {
      kind: 'aggravated_health',
      label: 'Mend aggravated Health',
      description: 'At nightfall, make three Rouse checks to mend one aggravated Health damage.',
      resource: 'aggravatedHealth',
      amount: Math.min(resources.aggravatedHealth || 0, 1),
      limit: 'night',
      rouseChecks: 3,
      requiresReason: false,
    },
  ];
}

function applyRecovery(before, recovery, limits = {}) {
  const amount = Math.max(0, Number(recovery?.amount) || 0);
  const next = { ...before };
  if (recovery?.resource === 'superficialWillpower') {
    next.superficialWillpower = Math.max(0, before.superficialWillpower - amount);
  } else if (recovery?.resource === 'aggravatedWillpower') {
    next.aggravatedWillpower = Math.max(0, before.aggravatedWillpower - amount);
  } else if (recovery?.resource === 'aggravatedHealth') {
    next.aggravatedHealth = Math.max(0, before.aggravatedHealth - amount);
  } else {
    throw new Error('Unsupported V5 recovery resource.');
  }
  return clampCharacterResources(next, limits);
}

function normalizeCharacterStateUpdate(proposal, { actorRef, visibility = 'player' } = {}) {
  const hungerDelta = normalizeResourceDelta(proposal.hungerDelta, 5);
  const superficialHealthDelta = normalizeResourceDelta(proposal.superficialHealthDelta, 10);
  const aggravatedHealthDelta = normalizeResourceDelta(proposal.aggravatedHealthDelta, 10);
  const superficialWillpowerDelta = normalizeResourceDelta(proposal.superficialWillpowerDelta, 10);
  const aggravatedWillpowerDelta = normalizeResourceDelta(proposal.aggravatedWillpowerDelta, 10);
  const reason = compactString(proposal.reason, 500);
  const deltas = [hungerDelta, superficialHealthDelta, aggravatedHealthDelta, superficialWillpowerDelta, aggravatedWillpowerDelta];
  if (!actorRef || deltas.some(delta => delta === null) || deltas.every(delta => delta === 0) || reason.length < 3) {
    return { rejected: { type: 'character_state', reason: 'Character state update requires a known actor, at least one valid resource delta, and a reason.' } };
  }
  if ([superficialHealthDelta, aggravatedHealthDelta, superficialWillpowerDelta, aggravatedWillpowerDelta].some(delta => delta < 0)) {
    return { rejected: { type: 'character_state', reason: 'Damage recovery must use an explicit mending or Willpower recovery procedure; the Director cannot subtract damage directly.' } };
  }
  return {
    accepted: {
      type: 'character_state',
      actorRef,
      actor: actorRef.name,
      hungerDelta,
      superficialHealthDelta,
      aggravatedHealthDelta,
      superficialWillpowerDelta,
      aggravatedWillpowerDelta,
      reason,
      visibility,
    },
  };
}

function normalizeMoralConsequenceUpdate(proposal, { actorRef, visibility = 'player' } = {}) {
  const stainsDelta = normalizeResourceDelta(proposal.stainsDelta, 5);
  const humanityDelta = normalizeResourceDelta(proposal.humanityDelta, 5);
  const reason = compactString(proposal.reason, 500);
  if (!actorRef || stainsDelta === null || humanityDelta === null || (stainsDelta === 0 && humanityDelta === 0) || reason.length < 3) {
    return { rejected: { type: 'moral_consequence', reason: 'Moral consequence requires a known actor, Stains/Humanity delta, and reason.' } };
  }
  return {
    accepted: {
      type: 'moral_consequence',
      actorRef,
      actor: actorRef.name,
      stainsDelta,
      humanityDelta,
      reason,
      visibility,
    },
  };
}

function normalizeFeedingUpdate(proposal, { actorRef, visibility = 'player' } = {}) {
  const hungerReduction = Number(proposal.hungerReduction);
  const vessel = compactString(proposal.vessel, 160);
  const method = compactString(proposal.method, 160);
  const resonance = compactString(proposal.resonance, 80);
  const notes = compactString(proposal.notes ?? proposal.reason, 600);
  const masqueradeRisk = ['none', 'low', 'moderate', 'high'].includes(proposal.masqueradeRisk) ? proposal.masqueradeRisk : null;
  const vesselHarmed = Boolean(proposal.vesselHarmed);
  const drainsVessel = Boolean(proposal.drainsVessel);
  if (!actorRef || !Number.isInteger(hungerReduction) || hungerReduction < 1 || hungerReduction > 5 || !vessel || !method || !masqueradeRisk || notes.length < 3) {
    return { rejected: { type: 'feeding', reason: 'Feeding update requires a known actor, hunger reduction 1-5, vessel, method, masquerade risk, and notes.' } };
  }
  if (!drainsVessel && impliesDrainingFeed(vessel, method, notes)) {
    return { rejected: { type: 'feeding', reason: 'Feeding update describes draining, killing, or taking it all but does not set drainsVessel true.' } };
  }
  return {
    accepted: {
      type: 'feeding',
      actorRef,
      actor: actorRef.name,
      hungerReduction,
      vessel,
      method,
      resonance,
      vesselHarmed: drainsVessel ? true : vesselHarmed,
      drainsVessel,
      masqueradeRisk,
      notes,
      visibility,
    },
  };
}

function sanitizeAcceptedUpdatesForFeeding(accepted, rejected = []) {
  const feedingActors = new Set(accepted
    .filter(update => update.type === 'feeding')
    .map(update => normalizeActorName(update.actor)));
  if (!feedingActors.size) return { accepted, rejected };

  const sanitizedAccepted = [];
  const sanitizedRejected = [...rejected];
  for (const update of accepted) {
    if (update.type === 'time') {
      sanitizedRejected.push({
        type: 'time',
        reason: 'Feeding is immediate by default; use manual world advancement or an explicit non-feeding time passage when meaningful time passes.',
      });
      continue;
    }
    if (update.type === 'character_state' && feedingActors.has(normalizeActorName(update.actor)) && update.hungerDelta !== 0) {
      const hasOtherResourceDelta = [
        update.superficialHealthDelta,
        update.aggravatedHealthDelta,
        update.superficialWillpowerDelta,
        update.aggravatedWillpowerDelta,
      ].some(delta => delta !== 0);
      sanitizedRejected.push({
        type: 'character_state',
        reason: 'Feeding Hunger changes are applied by the feeding update; do not duplicate them as character_state Hunger deltas.',
      });
      if (hasOtherResourceDelta) sanitizedAccepted.push({ ...update, hungerDelta: 0 });
      continue;
    }
    sanitizedAccepted.push(update);
  }
  return { accepted: sanitizedAccepted, rejected: sanitizedRejected };
}

function applyCharacterStateDelta(before, update, limits) {
  let after = clampCharacterResources({ ...before, hunger: before.hunger + update.hungerDelta }, limits);
  for (const [tracker, damageType, amount] of [
    ['health', 'aggravated', update.aggravatedHealthDelta],
    ['health', 'superficial', update.superficialHealthDelta],
    ['willpower', 'aggravated', update.aggravatedWillpowerDelta],
    ['willpower', 'superficial', update.superficialWillpowerDelta],
  ]) {
    if (amount <= 0) continue;
    after = applyDamage(after, prepareDamage({ tracker, damageType, amount, halveSuperficial: false }), limits).after;
  }
  return after;
}

function applyRouseResult(before, result, limits) {
  return clampCharacterResources({
    ...before,
    hunger: before.hunger + (result.hungerDelta || 0),
  }, limits);
}

function applyFeeding(before, update, limits) {
  const minimumHunger = update.drainsVessel ? 0 : 1;
  return clampCharacterResources({
    ...before,
    hunger: clamp(before.hunger - update.hungerReduction, minimumHunger, 5),
  }, limits);
}

function applyMoralConsequence(beforeMetadata = {}, update) {
  const before = {
    stains: Number.isInteger(beforeMetadata.stains) ? beforeMetadata.stains : 0,
    humanity: Number.isInteger(beforeMetadata.humanity) ? beforeMetadata.humanity : 7,
  };
  const after = {
    stains: clamp(before.stains + update.stainsDelta, 0, 10),
    humanity: clamp(before.humanity + update.humanityDelta, 0, 10),
  };
  return { before, after };
}

function formatFeedingSummary(update, before, after) {
  return `${update.actor} fed from ${update.vessel}; Hunger ${before.hunger} → ${after.hunger}.`;
}

function formatRouseSummary(actorName, result) {
  return `${actorName}: ${result.success ? 'Rouse check succeeded; Hunger unchanged.' : 'Rouse check failed; Hunger increased by 1.'}`;
}

function normalizeActivationName(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function titleCaseTraitName(name) {
  return String(name || '')
    .trim()
    .split(/\s+/)
    .map(part => part ? `${part[0].toUpperCase()}${part.slice(1)}` : '')
    .join(' ');
}

function activationCollectionsFromMetadata(metadata = {}) {
  return [
    ...(Array.isArray(metadata.disciplines) ? metadata.disciplines.map(item => ({ ...item, activationKind: 'power' })) : []),
    ...(Array.isArray(metadata.rituals) ? metadata.rituals.map(item => ({ ...item, activationKind: 'ritual' })) : []),
  ];
}

function activationCollectionsFromSummary(sheet = {}) {
  return [
    ...(Array.isArray(sheet.powers) ? sheet.powers.map(item => ({ ...item, activationKind: 'power' })) : []),
    ...(Array.isArray(sheet.rituals) ? sheet.rituals.map(item => ({ ...item, activationKind: 'ritual' })) : []),
  ];
}

function normalizeActivation(actor, chosen) {
  if (!chosen) return null;
  const rouseChecks = Number.isInteger(chosen.rouseChecks) ? chosen.rouseChecks : Number(chosen.rouseChecks) || 0;
  return {
    actor: actor?.name || chosen.actor || chosen.actorName || '',
    actorType: actor?.type || chosen.actorType || '',
    name: chosen.name,
    kind: chosen.activationKind,
    discipline: chosen.discipline || '',
    level: Number.isInteger(chosen.level) ? chosen.level : null,
    dicePool: typeof chosen.dicePool === 'string' ? chosen.dicePool.trim() : '',
    rouseChecks,
    rouseResolved: Number.isInteger(chosen.rouseResolved) ? chosen.rouseResolved : 0,
    summary: chosen.summary || '',
    requiredTime: chosen.requiredTime || '',
    ingredients: chosen.ingredients || '',
  };
}

function findActivationInMetadata(actor, name, kind = '') {
  const normalizedName = normalizeActivationName(name);
  const activations = activationCollectionsFromMetadata(actor?.metadata || actor || {});
  const chosen = activations.find(item => normalizeActivationName(item?.name) === normalizedName && (!kind || item.activationKind === kind));
  return normalizeActivation(actor, chosen);
}

function findActivationInSummary(actor, name, kind = '') {
  const normalizedName = normalizeActivationName(name);
  const activations = activationCollectionsFromSummary(actor?.sheetSummary || actor || {});
  const chosen = activations.find(item => normalizeActivationName(item?.name) === normalizedName && (!kind || item.activationKind === kind));
  return normalizeActivation(actor, chosen);
}

function activationRouseNarration(activation) {
  const label = activation.kind === 'ritual' ? 'ritual' : 'Discipline power';
  const remaining = Math.max(1, (activation.rouseChecks || 1) - (activation.rouseResolved || 0));
  const countText = activation.rouseChecks > 1 ? ` This is Rouse check ${(activation.rouseResolved || 0) + 1} of ${activation.rouseChecks}.` : '';
  const ritualText = activation.requiredTime ? ` Required time: ${activation.requiredTime}.` : '';
  const poolText = activation.dicePool ? ` After the Rouse cost is settled, the table will resolve ${activation.dicePool}.` : ' After the Rouse cost is settled, the Director will resolve the sheet-listed effect.';
  return `${activation.name} is a sheet-listed ${label}${activation.discipline ? ` (${activation.discipline})` : ''} for ${activation.actor || 'the acting character'} with ${remaining} Rouse check${remaining === 1 ? '' : 's'} remaining.${countText}${ritualText} Roll before the effect is resolved.${poolText}`;
}

function activationRollNarration(activation, rouseResult = null) {
  const rouseText = rouseResult
    ? `The Rouse check ${rouseResult.success ? 'succeeds' : 'fails and Hunger rises'}, but the power still moves into its test. `
    : '';
  const ritualText = activation.requiredTime ? ` Required time: ${activation.requiredTime}.` : '';
  return `${rouseText}${activation.name} calls for ${activation.dicePool}.${ritualText} Roll the physical dice for the sheet-listed pool before the effect is narrated.`;
}

function activationResolutionContext(activation, rouseResult = null) {
  return {
    kind: 'sheet_activation',
    activation,
    rouseResult,
    instruction: `${activation.name} has paid its sheet-listed Rouse cost${activation.dicePool ? '' : ' and has no sheet-listed physical dice pool'}. Resolve the effect now without requesting another roll unless the fiction introduces a separate new uncertainty.`,
  };
}

function buildResolvedMechanicInstruction(rollResult = null) {
  if (rollResult?.kind === 'sheet_activation') {
    return `\nA sheet-listed power or ritual activation has already had its required preliminary mechanics resolved by the rules code. Resolve that effect now and do not request another roll or Rouse check unless the fiction introduces a separate new uncertainty.
Sheet activation context JSON: ${JSON.stringify(rollResult)}
Sheet activation interpretation rules:
- Respect the imported sheet power/ritual name, summary, required time, and Rouse result.
- If rouseResult.outcome is "failure", the server has already increased Hunger by 1, clamped to 5.
- Do not propose a character_state Hunger delta for the resolved Rouse check; the server already applied it.
- If the activation has no sheet-listed dice pool, resolve the effect according to the sheet summary and current fiction.
- Do not advance campaign time merely because a ritual lists required time unless the action or scene explicitly includes that elapsed time; use a scene-state beat or open question when time still needs to be paid at the table.`;
  }

  if (rollResult?.kind === 'sheet_activation_roll') {
    return `\nA sheet-listed power or ritual activation has already had its physical dice pool resolved by the rules code. Resolve that effect now and do not request another roll or Rouse check for the same activation unless the player attempts a separate new use.
Sheet activation roll context JSON: ${JSON.stringify(rollResult)}
Sheet activation roll interpretation rules:
- Respect the imported sheet power/ritual name, discipline, summary, required time, and dice pool.
- The embedded rollResult is the authoritative result for this activation.
- If outcome is "success", the sheet-listed power/ritual works according to the roll result and current fiction.
- If successes equal difficulty, this is a narrow success: the power works, but the margin is thin, costly, exposed, or tense.
- If outcome is "messy_critical", the activation succeeds powerfully but with a vampiric, frightening, or compromising edge.
- If outcome is "failure" or "bestial_failure", narrate failure or serious complication according to that outcome.
- Do not ask for the same activation roll again; continue the scene from this resolved power use.`;
  }

  if (rollResult?.kind === 'rouse_check') {
    return `\nA player-owned Rouse check has already been resolved by the rules code. Resolve that outcome now and do not request another roll or Rouse check.
Rouse check result JSON: ${JSON.stringify(rollResult)}
Rouse interpretation rules:
- A Rouse check uses one physical die.
- If outcome is "success", Hunger does not increase.
- If outcome is "failure", the server has already increased Hunger by 1, clamped to 5.
- Do not propose a character_state Hunger delta for the resolved Rouse check; the server already applied it.
- Do not propose a time update merely because a Rouse check resolved. Rouse checks are immediate unless the player or GM explicitly advances time.
- Narrate the action continuing with the Rouse consequence already accounted for.`;
  }

  if (rollResult) {
    return `\nA physical player roll has already been resolved by the rules code. Resolve that outcome now and do not request another roll.
Physical roll result JSON: ${JSON.stringify(rollResult)}
Roll interpretation rules:
- If outcome is "success", narrate the attempted action as succeeding.
- If successes equal difficulty, this is a narrow success: the action works, but the margin is thin, costly, exposed, or tense.
- A Hunger die showing 1 is only a bestial failure when the rules result says "bestialFailure": true or outcome is "bestial_failure".
- Do not convert a successful roll into failure because a Hunger die is 1.
- If outcome is "messy_critical", the action succeeds powerfully but with a vampiric, frightening, or compromising edge.
- If outcome is "failure" or "bestial_failure", narrate failure or serious complication according to that outcome.`;
  }

  return '';
}

function directorResponseKindGuidance({ rouseSchema }) {
  return `3. Use "rouse_check_required" only when the player character explicitly uses a V5 mechanic that requires a Rouse check, such as Blush of Life, Blood Surge, mending superficial damage, awakening for the night, an explicitly named Rouse check, or a known/configured power with a Rouse cost.
Required shape:
${rouseSchema}`;
}

function directorRules() {
  return `V5 rules package guidance:
- Do not roll player-character dice yourself.
- Do not roll Rouse checks yourself.
- For roll_required responses, prefer a precise V5 poolDescription such as "Composure + Subterfuge". When the actor has stored traits, the application derives the total dice pool from the character sheet and then derives Hunger dice from current Hunger. Include totalDice only as a fallback estimate for pools the sheet cannot resolve yet.
- Use imported character sheet summaries when choosing roll pools, Discipline powers, rituals, strengths, weaknesses, and Rouse-cost triggers. Do not invent powers that are not present on the sheet unless the player clearly describes a non-sheet action.
- For rouse_check_required responses, provide only actor, label, and reason. The player physically rolls one Rouse die.
- Do not narrate a Rouse-required action past whether Hunger increases.
- If a physical roll or Rouse result is provided, resolve it as "resolved_turn"; never request another roll or Rouse check in that response.
- Do not request a roll, Rouse check, power activation, feeding update, damage update, mend, Stain, or Hunger change that merely repeats a recent mechanical outcome.
- If the player seeks feeding from a plausible starting situation, help resolve the hunt/feed. Complications should emerge from the feeding attempt itself, such as witnesses, consent, concealment, Hunger, the Beast, vessel condition, or Masquerade risk, rather than unrelated sidetracks.
- Only request a Rouse check for an explicit V5 mechanical trigger. Blush of Life is an explicit Rouse-check trigger. Do not infer one from vague vampiric flavor, intimidation, anger, or "letting the Beast rise" unless the player names a Rouse-cost mechanic or configured power.
- High-stakes social asks that would alter evidence, security footage, access logs, institutional records, witness reports, police attention, or Masquerade exposure usually require a roll before the NPC agrees or the evidence changes. Use an appropriate V5 social pool such as Manipulation + Persuasion, Manipulation + Subterfuge, Charisma + Persuasion, or Intimidation depending on the approach.
- Deliberately reading a potential vessel's emotional state, resonance, feeding suitability, vulnerability, or hidden mood beyond obvious surface details usually requires a roll before giving a meaningful answer. Use Wits + Insight for emotional resonance and likely blood temperament; use Wits + Awareness when the read depends mainly on visible environmental tells. Difficulty is usually 2, or 1 if the tells are obvious.
- Player-character dice remain player-owned. Do not use character_state to replace an unresolved player roll, Rouse check, feeding choice, damage roll, or other player-facing rules procedure.
- Use character_state damage deltas only for damage whose final tracker marks have already been resolved. Do not pre-apply superficial halving in a delta, and never use a negative damage delta for healing; mending and Willpower recovery use their explicit procedures.
- Hunger deltas must be integers from -5 to 5 and final Hunger is clamped to 0-5 by the server.
- Use moral_consequence updates when the fiction clearly creates Stains or changes Humanity. StainsDelta and humanityDelta must be integers from -5 to 5. Do not apply Stains/Humanity vaguely; include a concise reason and keep visibility gm unless the consequence is obvious to the player.
- Draining/killing by feeding, obvious cruelty, betrayal of convictions, or severe Beast-driven harm should usually create a moral_consequence update or a GM-facing fact that flags Stains for review.
- Do not apply Stains merely because an ordinary controlled Kiss is predatory, pleasurable, or leaves a mortal dazed. Normal feeding can be morally ugly in tone without always creating a mechanical Stain. Prefer Stains for draining/killing, serious harm, cruelty, coercion, abandonment of a harmed vessel, betrayal of a Conviction, or Beast-driven violence.
- Use feeding updates only when feeding has explicitly happened or has been clearly resolved by player choice and any needed roll. Do not infer feeding from Hunger narration, desire, temptation, or proximity to a vessel.
- Do not repeat a feeding update for an action that only observes, checks, talks about, or manages the aftermath of a prior Kiss. In aftermath turns, use event, fact, and scene_state updates for the vessel's dazed/fugue condition; do not reduce Hunger again.
- Feeding updates reduce Hunger; do not also propose a character_state Hunger delta for the same feeding.
- Feeding actor names must exactly match a known player character, NPC, or named scene participant. Unknown actors will be rejected.
- Feeding hungerReduction must be an integer from 1 to 5. Unless drainsVessel is true, the server will not reduce Hunger below 1.
- Use drainsVessel true only when the fiction clearly establishes draining/killing or an equivalent explicit exception. Do not casually drain vessels.
- Feeding updates must include vessel, method, masqueradeRisk ("none", "low", "moderate", or "high"), and notes. Include resonance when it matters or is established.
- If feeding creates witnesses, harm, suspicion, stains, Masquerade exposure, or social consequences, add separate fact, agenda, clock, event, or scene_state updates as appropriate.
- In Vampire: The Masquerade, the act of feeding through the bite is the Kiss. Treat the Kiss as intensely pleasurable, disorienting, intimate, and predatory for both vampire and mortal vessel unless the scene clearly establishes a different supernatural condition.
- Mortal vessels usually experience bliss, memory blur, fugue, pliancy, or brief incapacitation after the Kiss. Do not have a freshly fed-on mortal instantly snap into clear-headed alarm, interrogation, or normal action unless the feed was interrupted, botched, unusually violent, publicly witnessed, or another established pressure justifies it.
- After non-lethal feeding, use narration and scene_state/fact updates to leave the vessel dazed, euphoric, confused, weak, or missing a clean memory for a few minutes when that condition matters. Masquerade risk should usually come from witnesses, cameras, blood, violence, or bad positioning rather than the victim immediately understanding what happened.
- Willing or attracted vessels make feeding easier; they do not automatically remove uncertainty when the player is concealing the bite, feeding near potential witnesses, manipulating the vessel, keeping the vessel calm, or trying to stop cleanly.
- If the player tries to disguise feeding as kissing, intimacy, medical help, dancing, or another cover, request a roll before resolving the feed. Composure + Subterfuge is usually appropriate; Dexterity + Stealth is appropriate when the main risk is being seen. Use low difficulty, often 1, when the vessel is willing, attracted, isolated, or already expects intimacy.
- Treat "drain", "drain dry", "take it all", "kill by feeding", "the Beast takes over", and close wording/typos as a major lethal feeding escalation, not ordinary feeding. Do not downgrade those phrases into a brief drink.
- If a vessel has just been fed on and remains dazed, weakened, pliant, euphoric, disoriented, or memory-blurred, then "go back in", "keep drinking", "take more", "the Beast wants more", or similar phrasing is risky escalation. Usually request Composure + Resolve to stop/control the Beast before resolving; do not treat it as another routine safe sip unless the player explicitly commits to stopping early and the fiction supports it.
- If the player attempts to drain a vessel in a risky or public-adjacent scene, usually request a roll before resolving. Composure + Resolve can test stopping/control, while Composure + Subterfuge or Dexterity + Stealth can test concealing the act. Difficulty should be higher than a brief willing feed, often 3 or more when killing or near witnesses is at stake.
- If a physical roll result is provided for a draining, lethal feeding, or "stop before killing them" moment, obey the result strictly. Failure or bestial_failure means the feeding becomes catastrophic and cannot be softened into ordinary feeding or "too much but safely alive."
- If draining is resolved, the feeding update must set drainsVessel true and vesselHarmed true, may reduce Hunger to 0, and should add serious consequences: event, fact/knowledge, Masquerade clock/agenda pressure, scene_state threats, and later Stain/Humanity hooks when those systems exist.
- Hunger 0 from feeding requires killing, dying, death's door, or catastrophic mortal harm unless an explicit supernatural exception exists. Do not describe a drainsVessel true outcome as merely weakened, dizzy, or "alive but badly weakened."
- Do not advance campaign time for immediate feeding. Do not propose a time update with feeding unless the player or GM explicitly says time passes or the action clearly includes meaningful elapsed time beyond the feed.`;
}

function normalizedIntentText(...values) {
  return values.map(value => String(value || '').toLowerCase()).join(' ');
}

function detectCoreRouseMechanic(text, world = {}) {
  const normalized = normalizeActivationName(text);
  if (!normalized) return null;

  const mechanic = (() => {
    if (/\bblush of life\b/.test(normalized)) {
      return {
        label: 'Blush of Life',
        pattern: /\bblush of life\b/,
        reason: 'Blush of Life is an explicit V5 mechanic that requires a Rouse check.',
      };
    }
    if (/\bblood surge\b/.test(normalized)) {
      return {
        label: 'Blood Surge',
        pattern: /\bblood surge\b/,
        reason: 'Blood Surge is an explicit V5 mechanic that requires a Rouse check.',
      };
    }
    return null;
  })();
  if (!mechanic) return null;

  const actionIntent = new RegExp(
    `\\b(use|uses|using|activate|activates|activating|rouse|rouses|rousing|try|tries|trying|want|wants|intends|intending|prepare|prepares|preparing|will|going to|lets|let)\\b.{0,80}${mechanic.pattern.source}|${mechanic.pattern.source}.{0,80}\\b(use|uses|using|activate|activates|activating|rouse|rouses|rousing|try|tries|trying|want|wants|intends|intending|prepare|prepares|preparing|will|going to)\\b`,
  );
  const nonActionReference = new RegExp(
    `\\b(mention|mentions|mentioned|discuss|discusses|talk|talks|ask|asks|asked|remember|remembers|knows|know|learn|learns|learned)\\b.{0,80}${mechanic.pattern.source}`,
  );
  if (!actionIntent.test(normalized) || nonActionReference.test(normalized)) return null;

  const actors = Array.isArray(world?.actors) ? world.actors : [];
  const padded = ` ${normalized} `;
  const actorCandidates = actors
    .map(actor => {
      const name = normalizeActivationName(actor?.name);
      const aliases = Array.isArray(actor?.metadata?.aliases) ? actor.metadata.aliases : [];
      const aliasMatch = aliases.some(alias => {
        const normalizedAlias = normalizeActivationName(alias);
        return normalizedAlias && padded.includes(` ${normalizedAlias} `);
      });
      return {
        actor,
        score: name && padded.includes(` ${name} `) ? 2 : aliasMatch ? 1 : 0,
      };
    })
    .filter(candidate => candidate.score > 0)
    .sort((a, b) => b.score - a.score || Number(a.actor?.type === 'player-character') - Number(b.actor?.type === 'player-character'));

  const firstPerson = /\b(i|me|myself)\b.{0,80}(blush of life|blood surge)|\b(blush of life|blood surge)\b.{0,80}\b(i|me|myself)\b/.test(normalized);
  const playerCharacter = actors.find(actor => actor?.type === 'player-character');
  const chosenActor = firstPerson
    ? playerCharacter || actorCandidates[0]?.actor
    : actorCandidates[0]?.actor || playerCharacter;

  return {
    actor: chosenActor?.name || 'Player Character',
    label: mechanic.label,
    reason: mechanic.reason,
  };
}

function playerAttemptsFeeding(text) {
  return /\b(feed|feeds|feeding|fed|bite|bites|biting|drink|drinks|drinking|kiss|kisses|kissing|neck|vitae|blood)\b/.test(normalizedIntentText(text));
}

function playerOnlyPlansFeeding(text) {
  const normalized = normalizedIntentText(text);
  const planning = /\b(plan|plans|planning|propose|proposes|suggest|suggests|come up with|arrange|arranges|prepare|preparing|help (?:her|him|them)?\s*hunt|help (?:her|him|them)?\s*feed|looking for|look for|search for|find a|find the|find someone|scout|case|choose a|pick a|cover story|opportunity|tonight|later|when the|if the|would|could|will be free to feed|will try|can ask|can feed)\b/.test(normalized);
  const immediateExecution = /\b(i|we|he|she|they)\s+(?:am|are|is\s+)?(?:going to\s+)?(?:feed|feeds|bite|bites|drink|drinks|kiss|kisses)\b/.test(normalized)
    || /\b(i|we|he|she|they)\s+(?:push|pull|guide|grab|pin|hold|close|move|lean|go in|strike|lunge|take)\b[^.?!]{0,120}\b(feed|bite|drink|kiss|neck|blood)\b/.test(normalized)
    || /\b(while|as)\s+(i|we|he|she|they)\s+(?:feed|feeds|bite|bites|drink|drinks|kiss|kisses)\b/.test(normalized)
    || /\b(feed now|bite now|drink now|start feeding|begin feeding|go in for the kiss|go in for the bite)\b/.test(normalized);
  return planning && !immediateExecution;
}

function playerOnlyChecksFeedingAftermath(text) {
  const normalized = normalizedIntentText(text);
  return /\b(watch|check|observe|look|study|monitor|see how|reaction|reacts|aftermath|after the kiss|after kiss)\b/.test(normalized)
    && /\b(kiss|fed|feed|feeding|bite|blood|vessel)\b/.test(normalized)
    && !/\b(feed|feeding|bite|biting|drink|drinking|keep drinking|go back in|take more|more blood|drain|draining|take it all)\b/.test(normalized);
}

function playerAttemptsConcealedFeeding(text) {
  const normalized = normalizedIntentText(text);
  if (playerOnlyPlansFeeding(normalized)) return false;
  return playerAttemptsFeeding(normalized) && /\b(hidden|hide|hiding|conceal|concealed|discreet|discreetly|smooth|smoothly|subtle|subtly|pretend|kiss|play it off|stealth|screen|screens|screening|block|blocking|cover|covering|lookout|look out|keep watch|keep a watch|stand watch|watch for|hide from view)\b/.test(normalized);
}

function actorNamesFromWorld(world = {}) {
  return Array.isArray(world?.actors)
    ? world.actors.map(actor => actor?.name).filter(Boolean)
    : [];
}

function inferFeedingActor(text, world = {}) {
  const normalized = normalizedIntentText(text);
  const names = actorNamesFromWorld(world);
  const playerName = world.actors?.find(actor => actor?.type === 'player-character')?.name || 'Player Character';
  const otherNames = names.filter(name => name.toLowerCase() !== playerName.toLowerCase());
  for (const name of otherNames) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const namedActorPattern = new RegExp(`\\b${escaped.toLowerCase()}\\b[^.?!]{0,140}\\b(feed|feeds|feeding|bite|bites|biting|kiss|kisses|kissing|drink|drinks|drinking)\\b|\\b(feed|feeds|feeding|bite|bites|biting|kiss|kisses|kissing|drink|drinks|drinking)\\b[^.?!]{0,140}\\b${escaped.toLowerCase()}\\b`);
    if (namedActorPattern.test(normalized)) return name;
  }
  const companionNamed = otherNames.find(name => normalized.includes(name.toLowerCase()));
  if (companionNamed && /\b(your turn|her turn|his turn|their turn|she can feed|he can feed|they can feed|let her feed|let him feed|let them feed|while she feeds|while he feeds|while they feed|i(?:'ll| will)? keep (?:a )?(?:lookout|look out|watch)|i (?:screen|hide|cover|block))\b/.test(normalized)) {
    return companionNamed;
  }
  return playerName;
}

function inferNamedActor(text, world = {}, fallback = 'Player Character') {
  const normalized = ` ${normalizeActivationName(text)} `;
  const names = actorNamesFromWorld(world);
  const lower = String(text || '').toLowerCase();
  const rollIndex = (() => {
    const indices = ['roll', 'test', 'check', 'dice', 'pool', 'determine', 'succeed', 'success']
      .map(term => lower.lastIndexOf(term))
      .filter(index => index >= 0);
    return indices.length ? Math.min(...indices) : lower.length;
  })();
  const preceding = lower.slice(0, rollIndex);
  const following = lower.slice(rollIndex);
  const genderedPronoun = /\b(she|her|herself)\b/.test(following)
    ? 'female'
    : /\b(he|him|himself|his)\b/.test(following)
      ? 'male'
      : null;
  if (genderedPronoun) {
    const pronounCandidates = names
      .map(name => {
        const normalizedName = normalizeActivationName(name);
        return {
          name,
          index: normalizedName ? preceding.lastIndexOf(normalizedName) : -1,
        };
      })
      .filter(candidate => candidate.index >= 0)
      .sort((a, b) => b.index - a.index);
    const likely = pronounCandidates[0];
    if (likely?.name) return likely.name;
  }
  const nearestBeforeRoll = names
    .map(name => {
      const normalizedName = normalizeActivationName(name);
      return {
        name,
        index: normalizedName ? preceding.lastIndexOf(normalizedName) : -1,
      };
    })
    .filter(candidate => candidate.index >= 0)
    .sort((a, b) => b.index - a.index)[0];
  if (nearestBeforeRoll?.name && playerRequestsExplicitOutcomeRoll(text)) return nearestBeforeRoll.name;
  const direct = names.find(name => {
    const normalizedName = normalizeActivationName(name);
    return normalizedName && normalized.includes(` ${normalizedName} `);
  });
  if (direct) return direct;
  if (/\b(i|me|my|myself|he|him|his)\b/.test(normalized)) {
    return names.find(name => name.toLowerCase() === fallback.toLowerCase()) || fallback;
  }
  return names.find(name => name.toLowerCase() === fallback.toLowerCase()) || names[0] || fallback;
}

function inferLikelyVessel(world = {}) {
  const participants = Array.isArray(world?.sceneState?.participants) ? world.sceneState.participants : [];
  const actors = new Set(actorNamesFromWorld(world).map(name => name.toLowerCase()));
  const candidate = participants.find(participant => {
    const name = String(participant?.name || '');
    if (!name || actors.has(name.toLowerCase())) return false;
    const text = normalizedIntentText(name, participant.aliases?.join(' '), participant.activity, participant.position);
    return /\b(vessel|student|target|prey|victim|dazed|pliant|hoodie|mortal|alone|lone)\b/.test(text);
  });
  return candidate?.name || 'the vessel';
}

function playerRequestsRealizationRoll(text) {
  if (explicitTraitPoolFromText(text)) return false;
  const normalized = normalizedIntentText(text);
  const rollLanguage = /\b(roll|test|check|dice|pool)\b/.test(normalized)
    || /\b(wits|awareness|insight|perception)\b/.test(normalized);
  const realizeLanguage = /\b(realize|realizes|realise|realises|understand|understands|figure out|figures out|make sense|makes sense|notice|notices|clock|recognize|recognizes|determine|determines|deduce|deduces|read the situation|assess|assesses)\b/.test(normalized);
  const uncertaintyLanguage = /\b(if|whether|what happened|what has happened|what is happening|what went wrong|how bad|what he is witnessing|what she is witnessing|what they are witnessing)\b/.test(normalized);
  return rollLanguage && realizeLanguage && uncertaintyLanguage;
}

function playerAttemptsPanicSelfControl(text) {
  const normalized = normalizedIntentText(text);
  const panicState = /\b(panic|panics|panicking|panic attack|full blown panic|freak out|freaking out|break down|spiral|losing control|lose control|shaken|hysterical)\b/.test(normalized);
  const controlAttempt = /\b(compose|composes|composed|composure herself|composure himself|composure themselves|calm|calms|steady|steadies|pull herself together|pull himself together|pull themselves together|keep it together|hold it together|control herself|control himself|control themselves|before she freaks|before he freaks|before they freak)\b/.test(normalized);
  return panicState && controlAttempt;
}

function explicitTraitPoolFromText(text) {
  const value = String(text || '');
  const match = /\b(strength|dexterity|stamina|charisma|manipulation|composure|intelligence|wits|resolve)\s*(?:\+|and)\s*([a-z][a-z\s]{1,28})\b/i.exec(value);
  if (!match) return null;
  const left = titleCaseTraitName(match[1]);
  const right = titleCaseTraitName(match[2].replace(/\b(?:roll|check|test|difficulty|diff|will|would|should|can|to|if|whether)\b.*$/i, '').trim());
  return right ? `${left} + ${right}` : null;
}

function playerRequestsExplicitOutcomeRoll(text) {
  const normalized = normalizedIntentText(text);
  const rollLanguage = /\b(a\s+)?(roll|test|check|dice|pool)\b/.test(normalized);
  if (!rollLanguage) return false;
  const outcomeLanguage = /\b(determine|determines|decide|decides|resolve|resolves|see if|see whether|find out|outcome|success|succeed|succeeds|failure|fail|fails|works|happens|goes wrong|how well|how badly|how much|whether|if)\b/.test(normalized);
  const gmCallLanguage = /\b(roll (?:will|should|would|can)|test (?:will|should|would|can)|check (?:will|should|would|can)|if (?:he|she|they|i|we|it) (?:succeed|succeeds|fail|fails)|whether (?:he|she|they|i|we|it)|determine (?:the )?(?:outcome|result)|decide (?:the )?(?:outcome|result))\b/.test(normalized);
  return outcomeLanguage && gmCallLanguage;
}

function playerAttemptsRiskyEvidenceSocialAsk(text) {
  const normalized = normalizedIntentText(text);
  const socialPush = /\b(talk|convince|persuade|pressure|imply|suggest|ask|offer|promise|story|cover story|pull on|heartstrings|bargain|deal|make it up|favor|help her|help them)\b/.test(normalized);
  const evidenceTarget = /\b(delet\w*|eras\w*|purg\w*|corrupt\w*|remov\w*|wip\w*|hid\w*|hiding|cover\w*|alter\w*|destroy\w*|los\w*|bury|buried)\b/.test(normalized)
    && /\b(camera|clip|footage|recording|video|security|access log|logs?|evidence|witness report|system)\b/.test(normalized);
  const riskContext = /\b(before anyone|reviews?|harmless mistake|better for both|security|suspicious|caught|restricted|masquerade|wrong attention|footage)\b/.test(normalized);
  return socialPush && evidenceTarget && riskContext;
}

function playerAttemptsResonanceRead(text) {
  const normalized = normalizedIntentText(text);
  if (/\b(corpse|body|dead|death|cleanup|clean up|cover up|situation|scene|accident|aftermath)\b/.test(normalized)
    && !/\b(resonance|sanguine|choleric|melancholic|phlegmatic|dyscrasia|emotional resonance|blood resonance)\b/.test(normalized)) {
    return false;
  }
  const scrutiny = /\b(size (?:her|him|them|the target|the student|the vessel) up|study|studies|analyz\w*|read|reads|really see|look deeper|assess|gauge|judge|categor\w*|profile|scrutin\w*|get a read|tell what|figure out)\b/.test(normalized);
  const resonanceTarget = /\b(resonance|sanguine|choleric|melancholic|phlegmatic|dyscrasia|blood|vessel|prey|target|student|victim|feelings?|emotions?|emotional state|mood|passion|passionate|desire|lonely|vulnerable|drunk|tired|guarded)\b/.test(normalized);
  const huntingContext = /\b(hunt|hunting|feed|feeding|vessel|prey|target|blood|resonance|sanguine|choleric|melancholic|phlegmatic|dyscrasia)\b/.test(normalized);
  return scrutiny && resonanceTarget && huntingContext;
}

function playerAttemptsDraining(text, world = {}) {
  const normalized = normalizedIntentText(text);
  if (/\b(drain|drained|draining|dry|take it all|take all|kill by feeding|bleed out|beast take|beast takes|sate my hunger fully|sate.*fully|completely)\b/.test(normalized)) {
    return true;
  }
  const sceneText = normalizedIntentText(JSON.stringify(world?.sceneState || {}));
  const vesselAlreadyCompromised = /\b(weakened|too much|too-deep|too deep|overlong|pale|shaky|sag|barely conscious|visibly weakened|dazed|euphoric|disoriented|pliant|not fully oriented|after the kiss|memory blur|fed briefly|second feeding)\b/.test(sceneText);
  return vesselAlreadyCompromised && /\b(finish the job|finish it|keep going|go in for more|go back in|keep drinking|drink more|take more|more|fully|completely)\b/.test(normalized);
}

function sceneHasCompromisedVessel(world = {}) {
  const sceneText = normalizedIntentText(JSON.stringify(world?.sceneState || {}));
  return /\b(vessel|student|target|prey|victim|mortal)\b/.test(sceneText)
    && /\b(dazed|euphoric|disoriented|pliant|weakened|shaky|memory blur|memory-blurred|recovering from the kiss|fed upon|after the kiss|already fed|blood loss)\b/.test(sceneText);
}

function playerAttemptsSecondFeedingControl(text, world = {}) {
  if (!sceneHasCompromisedVessel(world)) return false;
  const normalized = normalizedIntentText(text);
  const secondFeed = /\b(second feed|second feeding|another feed|another controlled feed|another drink|one more drink|go in for a second|go in for another|go back in|feed again|feeds again|take a little more|take only|only takes|amount she needs|amount he needs|amount they need|controlled feed|controlled feeding)\b/.test(normalized);
  const feedingContext = /\b(feed|feeding|kiss|drink|blood|take|takes|vessel|student|prey|hunger)\b/.test(normalized);
  return secondFeed && feedingContext;
}

function directorHasFeeding(director) {
  return Array.isArray(director?.updates) && director.updates.some(update => update?.type === 'feeding');
}

function directorHasDrainingFeed(director) {
  return Array.isArray(director?.updates) && director.updates.some(update => update?.type === 'feeding' && update.drainsVessel === true);
}

function directorHasUnjustifiedOrdinaryFeedingStain(director) {
  const updates = Array.isArray(director?.updates) ? director.updates : [];
  const hasNonHarmfulFeed = updates.some(update => update?.type === 'feeding' && update.drainsVessel !== true && update.vesselHarmed !== true);
  if (!hasNonHarmfulFeed) return false;
  return updates.some(update => {
    if (update?.type !== 'moral_consequence' || Number(update.stainsDelta || 0) <= 0) return false;
    const reason = normalizedIntentText(update.reason);
    const justified = /\b(drain|drained|draining|kill|killed|death|dead|dying|cruel|cruelty|torture|betray|betrayal|conviction|bestial|messy|harm|harmed|violence|abandon|abandoned|coerce|forced|violate|violation)\b/.test(reason);
    return !justified;
  });
}

function directorDrainingFeedIsFictionallySevere(director) {
  if (!directorHasDrainingFeed(director)) return true;
  const text = normalizedIntentText(director.narration, JSON.stringify(director.updates || []));
  const severe = /\b(dead|dies|died|death|dying|corpse|body|lifeless|no pulse|heart stops|heartbeat stops|death's door|on deaths door|on death's door|near death|catastrophic|mortal danger)\b/.test(text);
  const softened = /\b(alive but|still alive|alive,|weakened but alive|badly weakened|only weakened|merely weakened|dizzy and weakened)\b/.test(text);
  return severe && !softened;
}

function validateDirectorForPlayerIntent(director, { playerMessage, world }) {
  if (director.kind !== 'resolved_turn') return null;
  if (playerOnlyChecksFeedingAftermath(playerMessage) && directorHasFeeding(director)) {
    return {
      kind: 'replayed_feeding',
      message: 'The player is only observing or checking the aftermath of a prior Kiss/feed. Do not add a new feeding update, Hunger reduction, or Stains for the prior feed. Use event, fact, and scene_state updates to show the vessel remains dazed, euphoric, confused, weak, memory-blurred, or vulnerable.',
    };
  }
  if (playerAttemptsDraining(playerMessage, world) && !directorHasDrainingFeed(director)) {
    return {
      kind: 'draining',
      message: 'The player is attempting to drain/take it all/finish a compromised or just-fed vessel. Return roll_required for the risky lethal escalation, usually Composure + Resolve, or resolve it with a feeding update that sets drainsVessel true and vesselHarmed true. Do not narrate this as ordinary feeding or merely "one more brief drink" unless a roll result or explicit player choice supports stopping.',
    };
  }
  if (playerAttemptsSecondFeedingControl(playerMessage, world) && director.kind === 'resolved_turn') {
    return {
      kind: 'second_feeding_control',
      actor: inferFeedingActor(playerMessage, world),
      vessel: inferLikelyVessel(world),
      message: 'The player is attempting a second/extra controlled feed from a vessel who is already dazed or compromised by the Kiss. Return roll_required before resolving it, usually Composure + Resolve to stop at the intended amount. Do not resolve the second feed as automatically safe.',
    };
  }
  if (directorHasDrainingFeed(director) && !directorDrainingFeedIsFictionallySevere(director)) {
    return {
      kind: 'draining_severity',
      message: 'The response sets drainsVessel true, which can reduce Hunger to 0. The fiction must treat this as killing, dying, death\'s door, or catastrophic mortal harm. Do not describe the vessel as merely weakened, dizzy, or still alive but shaken unless an explicit exception prevents death.',
    };
  }
  if (playerRequestsRealizationRoll(playerMessage)) {
    return {
      kind: 'realization_roll',
      actor: inferNamedActor(playerMessage, world),
      message: 'The player explicitly requested a roll/test/check to determine whether the character notices, realizes, understands, or makes sense of what happened. Return roll_required before deciding what they correctly infer. Wits + Awareness is usually appropriate for immediate sensory realization; Wits + Insight is appropriate for motive/emotional interpretation.',
    };
  }
  if (playerAttemptsPanicSelfControl(playerMessage)) {
    return {
      kind: 'panic_self_control',
      actor: inferNamedActor(playerMessage, world),
      message: 'A character in an immediate crisis is trying to compose themselves, calm down, or avoid panicking/freaking out. Return roll_required before deciding whether they regain control. Composure + Resolve is usually appropriate.',
    };
  }
  if (playerRequestsExplicitOutcomeRoll(playerMessage)) {
    return {
      kind: 'player_called_roll',
      actor: inferNamedActor(playerMessage, world),
      poolDescription: explicitTraitPoolFromText(playerMessage) || 'Player-called roll',
      message: 'The player explicitly called for a roll/test/check to determine an uncertain outcome. Return roll_required before resolving the outcome. If the player named a pool, use that pool; otherwise use a generic player-called roll request so the table can provide the appropriate dice.',
    };
  }
  if (playerAttemptsConcealedFeeding(playerMessage)) {
    const actor = inferFeedingActor(playerMessage, world);
    return {
      kind: 'concealed_feeding',
      actor,
      vessel: inferLikelyVessel(world),
      message: 'The player is attempting concealed feeding. Return roll_required before resolving the feed, usually Composure + Subterfuge, or Dexterity + Stealth when being seen is the main risk. Favorable setup can be Difficulty 1, but do not skip the roll when concealment/control is the stated goal.',
    };
  }
  if (playerAttemptsRiskyEvidenceSocialAsk(playerMessage)) {
    return {
      kind: 'risky_evidence_social',
      message: 'The player is trying to persuade, pressure, bargain for, or socially engineer someone into deleting/altering/hiding security footage, access logs, evidence, or similar institutional records. This is a high-stakes social action with Masquerade or practical exposure consequences. Return roll_required before deciding whether the evidence is deleted or the NPC agrees, usually Manipulation + Persuasion, Manipulation + Subterfuge, or Charisma + Persuasion depending on approach.',
    };
  }
  if (playerAttemptsResonanceRead(playerMessage)) {
    return {
      kind: 'resonance_read',
      message: 'The player is deliberately studying a potential vessel to infer emotional state, resonance, suitability, vulnerability, or hidden mood beyond obvious surface details. Return roll_required before giving a meaningful read. Wits + Insight is usually appropriate for emotional resonance; Wits + Awareness is appropriate when the read depends mainly on visible environmental tells. Difficulty is usually 2, or 1 if the tells are especially obvious.',
    };
  }
  if (directorHasUnjustifiedOrdinaryFeedingStain(director)) {
    return {
      kind: 'ordinary_feeding_stain',
      message: 'Do not apply Stains merely because a controlled, non-harmful Kiss is predatory or pleasurable. Stains should usually require draining/killing, serious harm, cruelty, betrayal of a Conviction, abandonment of a harmed vessel, coercion, or another explicit moral trigger. Remove the moral_consequence unless the fiction establishes one of those triggers.',
    };
  }
  return null;
}

function pendingRollAttemptsDraining(pendingRoll, rollResult = null) {
  const text = normalizedIntentText(
    pendingRoll?.label,
    pendingRoll?.pool_description,
    pendingRoll?.setup_narration,
    JSON.stringify(rollResult || {}),
  );
  const explicitDrain = /\b(drain|drained|draining|drain dry|take it all|take all|completely dry|kill by feeding|lethal feeding|beast wins|beast takes|last mouthful)\b/.test(text);
  const failedFeedingControl = /\b(stop before|control|hold back|pull back|resist|restraint|restrain|escalat(?:e|ing|ion)|overfeed|overfeeding|too much|second feeding|second drink|keep drinking|go back in|the beast wants more|beast)\b/.test(text)
    && /\b(feed|feeding|kiss|drink|drinking|blood|vessel|hunger|beast)\b/.test(text);
  return explicitDrain || failedFeedingControl;
}

function rollFailedControl(result = {}) {
  return result.outcome === 'failure'
    || result.outcome === 'bestial_failure'
    || result.bestialFailure === true
    || (Number.isInteger(result.margin) && result.margin < 0);
}

function validateDirectorForPostRollIntent(director, { pendingRoll, rollResult }) {
  if (director.kind !== 'resolved_turn') return null;
  const pendingText = normalizedIntentText(pendingRoll?.label, pendingRoll?.pool_description, pendingRoll?.setup_narration);
  const expectedFeedingActor = pendingRoll?.actor_name;
  const pendingWasFeeding = expectedFeedingActor && /\b(feed|feeding|kiss|bite|conceal the feeding|drain the vessel)\b/.test(pendingText);
  if (pendingWasFeeding && directorHasFeeding(director)) {
    const mismatchedFeed = director.updates.find(update => update?.type === 'feeding' && update.actor !== expectedFeedingActor);
    if (mismatchedFeed) {
      return {
        kind: 'feeding_actor_mismatch',
        expectedActor: expectedFeedingActor,
        message: `The resolved roll was for ${expectedFeedingActor}, but the feeding update was assigned to ${mismatchedFeed.actor || 'another actor'}. Keep the feeding actor exactly aligned with the pending roll actor. Return resolved_turn with any feeding update actor set to "${expectedFeedingActor}", and narrate ${expectedFeedingActor} as the one feeding. Do not reassign the feeding actor.`,
      };
    }
  }
  if (!pendingRollAttemptsDraining(pendingRoll, rollResult) || !rollFailedControl(rollResult)) {
    return directorHasDrainingFeed(director) && !directorDrainingFeedIsFictionallySevere(director)
      ? {
          kind: 'draining_severity',
          message: 'The response sets drainsVessel true, which can reduce Hunger to 0. The fiction must treat this as killing, dying, death\'s door, or catastrophic mortal harm. Do not describe the vessel as merely weakened, dizzy, or still alive but shaken unless an explicit exception prevents death.',
        }
      : null;
  }
  if (!directorHasDrainingFeed(director)) {
    return {
      kind: 'failed_draining_roll',
      message: 'A failed or bestial physical roll for a draining/lethal feeding escalation means the Beast wins or the lethal escalation lands. Resolve it as catastrophic draining, not ordinary feeding. Return resolved_turn with a feeding update that sets drainsVessel true and vesselHarmed true, plus appropriate moral_consequence and scene/Masquerade consequences. Do not narrate the vessel as merely weak, frightened, close to collapse, or safely alive unless an explicit supernatural exception exists.',
    };
  }
  if (!directorDrainingFeedIsFictionallySevere(director)) {
    return {
      kind: 'draining_severity',
      message: 'The failed draining-control roll produced a drainsVessel outcome. The fiction must treat this as death, dying, death\'s door, or catastrophic mortal harm. Do not soften it into a normal overfeed or a harmless scare.',
    };
  }
  return null;
}

function fallbackRollForSemanticIntent(intent) {
  const actor = intent?.actor || 'Player Character';
  const vessel = intent?.vessel || 'the vessel';
  if (intent?.kind === 'draining' || intent?.kind === 'draining_severity') {
    return {
      kind: 'roll_required',
      narration: `The Beast surges toward the last, terrible mouthful. ${vessel} is already compromised, nearby eyes are still close enough to matter, and this is no longer a discreet sip. Before the night decides whether this becomes murder, roll to see whether ${actor} can control or conceal the lethal escalation.`,
      rollRequest: {
        actor,
        label: 'Drain the vessel',
        poolDescription: 'Composure + Resolve',
        totalDice: 4,
        difficulty: 3,
      },
    };
  }
  if (intent?.kind === 'second_feeding_control') {
    return {
      kind: 'roll_required',
      narration: `${vessel} is already softened by the Kiss, which makes another drink possible but dangerous. If ${actor} goes back in, the real question is not access anymore; it is restraint. Roll to see whether ${actor} can take only the intended amount and stop before the Beast turns a controlled second feed into catastrophic harm.`,
      rollRequest: {
        actor,
        label: 'Control the second feeding',
        poolDescription: 'Composure + Resolve',
        totalDice: 4,
        difficulty: 2,
      },
    };
  }
  if (intent?.kind === 'concealed_feeding') {
    return {
      kind: 'roll_required',
      narration: `${vessel} is close and distracted, which makes the opening possible. The danger is making the Kiss look like intimacy or ordinary concern, keeping the vessel calm, and hiding the moment from nearby witnesses, reflections, cameras, or anyone rounding the corner.`,
      rollRequest: {
        actor,
        label: 'Conceal the feeding',
        poolDescription: 'Composure + Subterfuge',
        totalDice: 4,
        difficulty: 1,
      },
    };
  }
  if (intent?.kind === 'realization_roll') {
    return {
      kind: 'roll_required',
      narration: `${actor} has only fragments to work from: posture, sound, panic, the body language inside the room, and the ugly change in the air. Roll to see how clearly ${actor} understands what just happened before acting on it.`,
      rollRequest: {
        actor,
        label: 'Read the immediate aftermath',
        poolDescription: 'Wits + Awareness',
        totalDice: 4,
        difficulty: 2,
      },
    };
  }
  if (intent?.kind === 'panic_self_control') {
    return {
      kind: 'roll_required',
      narration: `${actor} is standing at the edge of panic with the room closing in around them. Before the scene can settle into action, roll to see whether ${actor} can steady themself enough to think, speak, or help without spiraling.`,
      rollRequest: {
        actor,
        label: 'Keep control under panic',
        poolDescription: 'Composure + Resolve',
        totalDice: 4,
        difficulty: 2,
      },
    };
  }
  if (intent?.kind === 'player_called_roll') {
    return {
      kind: 'roll_required',
      narration: `The outcome is uncertain enough that the table calls for dice. Roll now, then resolve the next beat from the result before deciding how the situation lands.`,
      rollRequest: {
        actor,
        label: 'Player-called roll',
        poolDescription: intent.poolDescription || 'Player-called roll',
        totalDice: 4,
        difficulty: 2,
      },
    };
  }
  if (intent?.kind === 'risky_evidence_social') {
    return {
      kind: 'roll_required',
      narration: 'Removing the evidence is a consequential favor. The witness could agree, refuse, or ask for something in return.',
      rollRequest: {
        actor,
        label: 'Convince the witness to remove the evidence',
        poolDescription: 'Manipulation + Persuasion',
        totalDice: 3,
        difficulty: 3,
      },
    };
  }
  if (intent?.kind === 'resonance_read') {
    return {
      kind: 'roll_required',
      narration: 'A closer read could reveal the vessel’s resonance before anyone approaches.',
      rollRequest: {
        actor,
        label: 'Read the vessel’s resonance',
        poolDescription: 'Wits + Insight',
        totalDice: 4,
        difficulty: 2,
      },
    };
  }
  return null;
}

function fallbackRollForPlayerIntent(playerMessage, world = {}) {
  if (playerAttemptsDraining(playerMessage, world)) {
    return fallbackRollForSemanticIntent({
      kind: 'draining',
      actor: inferFeedingActor(playerMessage, world),
      vessel: inferLikelyVessel(world),
    });
  }
  if (playerAttemptsSecondFeedingControl(playerMessage, world)) {
    return fallbackRollForSemanticIntent({
      kind: 'second_feeding_control',
      actor: inferFeedingActor(playerMessage, world),
      vessel: inferLikelyVessel(world),
    });
  }
  if (playerAttemptsConcealedFeeding(playerMessage)) {
    return fallbackRollForSemanticIntent({
      kind: 'concealed_feeding',
      actor: inferFeedingActor(playerMessage, world),
      vessel: inferLikelyVessel(world),
    });
  }
  if (playerRequestsRealizationRoll(playerMessage)) {
    return fallbackRollForSemanticIntent({
      kind: 'realization_roll',
      actor: inferNamedActor(playerMessage, world),
    });
  }
  if (playerAttemptsPanicSelfControl(playerMessage)) {
    return fallbackRollForSemanticIntent({
      kind: 'panic_self_control',
      actor: inferNamedActor(playerMessage, world),
    });
  }
  if (playerRequestsExplicitOutcomeRoll(playerMessage)) {
    return fallbackRollForSemanticIntent({
      kind: 'player_called_roll',
      actor: inferNamedActor(playerMessage, world),
      poolDescription: explicitTraitPoolFromText(playerMessage) || 'Player-called roll',
    });
  }
  if (playerAttemptsRiskyEvidenceSocialAsk(playerMessage)) {
    return fallbackRollForSemanticIntent({ kind: 'risky_evidence_social' });
  }
  if (playerAttemptsResonanceRead(playerMessage)) {
    return fallbackRollForSemanticIntent({ kind: 'resonance_read' });
  }
  return null;
}

function inferDrainingVessel(pendingRoll, director) {
  const proposedFeed = Array.isArray(director?.updates)
    ? director.updates.find(update => update?.type === 'feeding' && update.vessel)
    : null;
  if (proposedFeed?.vessel && !/^the vessel$/i.test(proposedFeed.vessel)) return proposedFeed.vessel;
  const sceneUpdate = Array.isArray(director?.updates)
    ? director.updates.find(update => update?.type === 'scene_state' && Array.isArray(update.participants))
    : null;
  const participant = sceneUpdate?.participants?.find(item => {
    const text = normalizedIntentText(item?.name, item?.aliases?.join(' '), item?.activity, item?.position);
    return /\b(student|vessel|victim|prey|mortal|target)\b/.test(text)
      && /\b(catastrophic|dying|death|dead|drained|body|disastrous|harmed)\b/.test(text);
  });
  if (participant?.name) return participant.name;
  const text = String(pendingRoll?.prompt || pendingRoll?.setup_narration || '');
  const namedMatch = text.match(/\b(?:drain|feed(?:ing)? from|bite|finish|take it all from)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/);
  return namedMatch?.[1] || 'the vessel';
}

function stripTrailingDecisionPrompt(text) {
  const value = String(text || '').trim();
  if (!value) return '';
  return value
    .replace(/\n+\s*(what do you do(?: now)?\??|what do you do[:?].*)\s*$/i, '')
    .trim();
}

function narrationSoftensFailedDraining(text) {
  return /\b(not dead|isn'?t dead|still alive|alive but|alive,|not just dazed|badly hurt but|badly harmed but|only wounded|only weakened|not lethal)\b/i.test(String(text || ''));
}

function narrationClearlySevereDraining(text) {
  return /\b(dead|dies|died|death|dying|corpse|body|lifeless|no pulse|heart stops|heartbeat stops|death's door|on death's door|catastrophic mortal harm|drained dry)\b/i.test(String(text || ''));
}

function forcedDrainPreservedUpdate(update) {
  return ['clock', 'agenda', 'relationship'].includes(update?.type);
}

function forceFailedDrainingOutcome(director, { pendingRoll, rollResult }) {
  const actor = pendingRoll?.actor_name || 'Player Character';
  const vessel = inferDrainingVessel(pendingRoll, director);
  const baseNarration = stripTrailingDecisionPrompt(director?.narration);
  const forcedNarration = rollResult?.outcome === 'bestial_failure'
    ? `The Beast does not stop at enough.

The Kiss becomes a red, drowning fugue: pulse, throat, heat, and the terrible relief of taking everything the body can give. ${vessel} slackens against ${actor}, the first soft sounds of pleasure swallowed by the uglier silence of blood loss. By the time thought returns, the room has changed. The air smells sharply of copper, ${vessel} is limp and death-pale, and the night has crossed a line that cannot be uncrossed.

This is no longer a clean feed or a frightened overindulgence. ${vessel} is dead, dying, or on death's door, and every next choice is about containment, consequence, and whether anyone outside the room realizes what just happened.`
    : `The failed control check means the feeding goes too far.

The Kiss turns catastrophic. ${vessel} collapses into dying shock under ${actor}'s hands, pulse thinned to a terrifying thread and skin going pale beneath the room's low light. This is no longer ordinary feeding; it is the kind of harm that leaves a body, a witness, or both.

${vessel} is dead, dying, or on death's door, and every next choice is about containment, consequence, and whether anyone nearby realizes what just happened.`;
  const useBaseNarration = baseNarration
    && narrationClearlySevereDraining(baseNarration)
    && !narrationSoftensFailedDraining(baseNarration);
  const narration = useBaseNarration
    ? baseNarration
    : forcedNarration;

  const preservedUpdates = Array.isArray(director?.updates)
    ? director.updates.filter(forcedDrainPreservedUpdate)
    : [];

  return {
    kind: 'resolved_turn',
    narration,
    memoryDelta: `${actor} failed to stop the draining feed from becoming catastrophic; ${vessel} was left dead, dying, or on death's door.`,
    updates: [
      ...preservedUpdates,
      {
        type: 'feeding',
        actor,
        hungerReduction: 5,
        vessel,
        method: 'failed control during lethal Kiss',
        vesselHarmed: true,
        drainsVessel: true,
        masqueradeRisk: 'high',
        notes: 'A failed draining-control roll forced the feed into catastrophic mortal harm. Hunger may fall to 0 only because the vessel is dead, dying, or on death\'s door.',
        visibility: 'player',
      },
      {
        type: 'moral_consequence',
        actor,
        stainsDelta: rollResult?.outcome === 'bestial_failure' ? 2 : 1,
        humanityDelta: 0,
        reason: `${actor} catastrophically harmed or killed ${vessel} by feeding after failing to control the Beast.`,
        visibility: 'gm',
      },
      {
        type: 'event',
        summary: `${actor}'s failed draining-control roll turns the feeding into catastrophic harm against ${vessel}.`,
      },
      {
        type: 'scene_state',
        summary: `${actor} is with ${vessel} after a failed draining-control roll; ${vessel} is dead, dying, or on death's door.`,
        participants: [
          {
            name: actor,
            activity: 'recovering from a catastrophic feeding and deciding how to contain the fallout',
            awareOf: [vessel],
            watching: [vessel],
          },
          {
            name: vessel,
            activity: 'dead, dying, or on death\'s door after being drained',
            awareOf: [],
            watching: [],
            canSee: [],
            canHear: [],
          },
        ],
        visibleThreats: ['The vessel has been catastrophically drained.', 'Any witnesses, cameras, or nearby interruption could expose the feeding.'],
        openQuestions: ['Does the coterie hide the body, try emergency intervention, or contain witnesses first?'],
        gmNotes: ['Forced failed-drain guardrail replaced any softened overfeed state. Treat the vessel as dead, dying, or on death\'s door.'],
        recentBeats: [`${actor} failed the feeding-control roll.`, `${vessel} was catastrophically drained.`],
      },
      {
        type: 'fact',
        subject: vessel,
        predicate: 'condition',
        content: `${vessel} is dead, dying, or on death's door after being drained by ${actor}.`,
        visibility: 'gm',
        knownBy: [actor],
        confidence: 'known',
        knowledgeVisibility: 'gm',
      },
    ].slice(0, 8),
  };
}

function sanitizeDirectorForSemanticError(director, semanticError) {
  if (!director || director.kind !== 'resolved_turn' || !Array.isArray(director.updates)) return null;
  if (semanticError?.kind === 'replayed_feeding') {
    return {
      ...director,
      memoryDelta: director.memoryDelta || 'The prior feeding aftermath was observed without a new feeding event.',
      updates: director.updates.filter(update => update?.type !== 'feeding' && update?.type !== 'moral_consequence'),
    };
  }
  if (semanticError?.kind === 'ordinary_feeding_stain') {
    return {
      ...director,
      updates: director.updates.filter(update => update?.type !== 'moral_consequence'),
    };
  }
  return null;
}

function maxDisciplineLevels(sheet = {}) {
  const levels = new Map();
  const activations = [
    ...(Array.isArray(sheet.disciplines) ? sheet.disciplines : []),
    ...(Array.isArray(sheet.rituals) ? sheet.rituals : []),
  ];
  for (const item of activations) {
    const disciplineName = titleCaseTraitName(item.discipline || (item.dicePool?.includes('Blood Sorcery') ? 'blood sorcery' : ''));
    const level = Number(item.level);
    if (disciplineName && Number.isInteger(level) && level >= 0 && level <= 10) {
      levels.set(disciplineName, Math.max(levels.get(disciplineName) || 0, level));
    }
  }
  for (const name of Array.isArray(sheet.availableDisciplineNames) ? sheet.availableDisciplineNames : []) {
    const disciplineName = titleCaseTraitName(name);
    if (disciplineName && !levels.has(disciplineName)) levels.set(disciplineName, 0);
  }
  return [...levels.entries()];
}

export const vampireTheMasquerade5e = {
  id: VAMPIRE_THE_MASQUERADE_5TH_ID,
  label: 'Vampire: The Masquerade 5th Edition',
  aliases: ['v5', 'vtm5', 'vampire', 'vampire-the-masquerade'],
  defaultPlayerCharacter: 'Player Character',
  ui: {
    chronicleTitle: 'Storyteller Chronicle',
    resourceNoticeHeading: 'The Beast',
    dice: {
      normalDiceLabel: 'regular dice',
      hungerDiceLabel: 'Hunger dice',
      hungerConversionLabel: 'Hunger converts',
    },
    checks: {
      rouse: {
        label: 'Rouse check',
        shortLabel: 'Rouse',
        dieLabel: 'Rouse die',
        manualTitle: 'Manual Rouse check',
        manualDescription: 'Use this for Blush of Life, Blood Surge, waking, or any table-called Rouse check.',
      },
    },
    resources: {
      hunger: { label: 'Hunger', shortLabel: 'Hunger', min: 0, max: 5, tone: 'amber' },
      health: { label: 'Health damage', shortLabel: 'Health', superficialLabel: 'Health S', aggravatedLabel: 'Health A', superficialSuffix: 'S', aggravatedSuffix: 'A' },
      willpower: { label: 'Willpower damage', shortLabel: 'Willpower', superficialLabel: 'Willpower S', aggravatedLabel: 'Willpower A', superficialSuffix: 'S', aggravatedSuffix: 'A' },
      humanity: { label: 'Humanity', shortLabel: 'Humanity', min: 0, max: 10 },
      stains: { label: 'Stains', shortLabel: 'Stains', min: 0, max: 10 },
      experience: { label: 'Experience', shortLabel: 'Experience', min: 0, max: 999 },
    },
  },
  dice: {
    resolveRoll: resolveV5Roll,
    deriveHungerDice,
  },
  rouse: {
    resolveCheck: resolveRouseCheck,
  },
  conditions: {
    definitions: conditionDefinitions,
    derive: deriveConditions,
    applyPoolModifiers: applyConditionPoolModifiers,
  },
  resources: {
    hunger: { min: 0, max: 5, defaultPlayerValue: 1, defaultNpcValue: 0 },
    healthFallbackMax: 20,
    willpowerFallbackMax: 20,
    stains: { min: 0, max: 10 },
    humanity: { min: 0, max: 10 },
    stateFromRow: resourceStateFromRow,
    limitsFromMetadata: resourceLimitsFromMetadata,
    clampCharacterResources,
    normalizeResourceDelta,
    normalizeCharacterStateUpdate,
    normalizeMoralConsequenceUpdate,
    normalizeFeedingUpdate,
    sanitizeAcceptedUpdatesForFeeding,
    applyCharacterStateDelta,
    applyRouseResult,
    applyFeeding,
    applyMoralConsequence,
    formatFeedingSummary,
    formatRouseSummary,
  },
  recovery: {
    options: recoveryOptions,
    apply: applyRecovery,
  },
  damage: {
    configuration: {
      superficialHalving: true,
      overflowConvertsToAggravated: true,
    },
    prepare: prepareDamage,
    apply: applyDamage,
  },
  beast: {
    configuration: beastConfiguration,
    prepareTrigger: prepareBeastTrigger,
  },
  conflict: {
    configuration: conflictConfiguration,
    prepare: prepareConflict,
    resolveOpposed: resolveOpposedConflict,
  },
  sheet: {
    powerCollections: ['disciplines', 'rituals'],
    normalizeActivationName,
    findActivationInMetadata,
    findActivationInSummary,
    activationRouseNarration,
    activationRollNarration,
    activationResolutionContext,
    maxDisciplineLevels,
  },
  director: {
    buildResolvedMechanicInstruction,
    responseKindGuidance: directorResponseKindGuidance,
    rules: directorRules,
  },
  semantic: {
    validateDirectorForPlayerIntent,
    validateDirectorForPostRollIntent,
    fallbackRollForSemanticIntent,
    fallbackRollForPlayerIntent,
    detectCoreRouseMechanic,
    forceFailedDrainingOutcome,
    sanitizeDirectorForSemanticError,
  },
  updateTypes: {
    feeding: 'feeding',
    moralConsequence: 'moral_consequence',
    characterState: 'character_state',
  },
};
