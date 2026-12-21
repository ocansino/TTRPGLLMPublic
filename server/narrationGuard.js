const privateVisibilities = new Set(['gm', 'secret', 'system', 'private', 'hidden', 'unrevealed']);

const stopWords = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'being', 'but', 'by', 'for', 'from',
  'had', 'has', 'have', 'he', 'her', 'hers', 'him', 'his', 'i', 'in', 'into', 'is', 'it',
  'its', 'of', 'on', 'or', 'our', 'she', 'that', 'the', 'their', 'them', 'they', 'this',
  'to', 'was', 'were', 'will', 'with', 'you', 'your',
]);

const voluntaryActions = [
  { code: 'agree', narration: /\b(?:agree|agrees|agreed|accept|accepts|accepted)\b/i, player: /\b(?:agree|agreed|accept|accepted)\b/i },
  { code: 'refuse', narration: /\b(?:refuse|refuses|refused|reject|rejects|rejected)\b/i, player: /\b(?:refuse|refused|reject|rejected)\b/i },
  { code: 'promise', narration: /\b(?:promise|promises|promised|swear|swears|swore)\b/i, player: /\b(?:promise|promised|swear|swore)\b/i },
  { code: 'confess', narration: /\b(?:confess|confesses|confessed|admit|admits|admitted)\b/i, player: /\b(?:confess|confessed|admit|admitted)\b/i },
  { code: 'surrender', narration: /\b(?:surrender|surrenders|surrendered|yield|yields|yielded)\b/i, player: /\b(?:surrender|surrendered|yield|yielded)\b/i },
  { code: 'attack', narration: /\b(?:attack|attacks|attacked|strike|strikes|struck|kill|kills|killed)\b/i, player: /\b(?:attack|attacked|strike|struck|kill|killed)\b/i },
  { code: 'leave', narration: /\b(?:leave|leaves|left|depart|departs|departed|walks away|walked away)\b/i, player: /\b(?:leave|left|depart|walk away|walked away|return|returned|go back|head home|end the scene)\b/i },
  { code: 'follow', narration: /\b(?:follow|follows|followed|pursue|pursues|pursued)\b/i, player: /\b(?:follow|followed|pursue|pursued)\b/i },
  { code: 'reveal', narration: /\b(?:reveal|reveals|revealed|tell|tells|told|hand over|hands over|handed over)\b/i, player: /\b(?:reveal|revealed|tell|told|hand over|handed over)\b/i },
  { code: 'trust', narration: /\b(?:trust|trusts|trusted|forgive|forgives|forgave)\b/i, player: /\b(?:trust|trusted|forgive|forgave)\b/i },
];

const internalStates = [
  { code: 'feel', narration: /\b(?:feel|feels|felt)\b/i, player: /\b(?:feel|felt)\b/i },
  { code: 'believe', narration: /\b(?:believe|believes|believed)\b/i, player: /\b(?:believe|believed)\b/i },
  { code: 'think', narration: /\b(?:think|thinks|thought)\b/i, player: /\b(?:think|thought)\b/i },
  { code: 'want', narration: /\b(?:want|wants|wanted|desire|desires|desired)\b/i, player: /\b(?:want|wanted|desire|desired)\b/i },
  { code: 'decide', narration: /\b(?:decide|decides|decided|choose|chooses|chose)\b/i, player: /\b(?:decide|decided|choose|chose)\b/i },
  { code: 'know', narration: /\b(?:know|knows|knew|is certain|becomes certain)\b/i, player: /\b(?:know|knew|certain)\b/i },
  { code: 'hope', narration: /\b(?:hope|hopes|hoped)\b/i, player: /\b(?:hope|hoped)\b/i },
  { code: 'fear', narration: /\b(?:fear|fears|feared|is afraid)\b/i, player: /\b(?:fear|feared|afraid)\b/i },
  { code: 'remember', narration: /\b(?:remember|remembers|remembered|recall|recalls|recalled)\b/i, player: /\b(?:remember|remembered|recall|recalled)\b/i },
  { code: 'love_hate', narration: /\b(?:love|loves|loved|hate|hates|hated)\b/i, player: /\b(?:love|loved|hate|hated)\b/i },
];

function normalizeText(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function significantTokens(value) {
  return normalizeText(value)
    .split(' ')
    .filter(token => token.length >= 3 && !stopWords.has(token));
}

function compactStrings(value, limit = 24) {
  const output = [];
  const visit = item => {
    if (output.length >= limit || item === null || item === undefined) return;
    if (typeof item === 'string' || typeof item === 'number') {
      const text = String(item).trim();
      if (text) output.push(text);
      return;
    }
    if (Array.isArray(item)) {
      for (const entry of item) visit(entry);
      return;
    }
    if (typeof item === 'object') {
      for (const entry of Object.values(item)) visit(entry);
    }
  };
  visit(value);
  return output;
}

function isPrivateVisibility(value) {
  return privateVisibilities.has(String(value || '').trim().toLowerCase());
}

function playerCharacterNames(world = {}) {
  const names = (world.actors || [])
    .filter(actor => actor?.type === 'player-character' && actor.name)
    .map(actor => actor.name);
  return names.length ? names : ['Player Character'];
}

function subjectPattern(names = []) {
  const escaped = names
    .filter(Boolean)
    .map(name => String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`\\b(?:you|${escaped.join('|')})\\b`, 'i');
}

function sentenceContainsCommittedState(sentence, subject, definition) {
  const subjectMatch = sentence.match(subject);
  const stateMatch = sentence.match(definition.narration);
  if (!subjectMatch || !stateMatch || subjectMatch.index > stateMatch.index) return false;
  const between = sentence.slice(subjectMatch.index + subjectMatch[0].length, stateMatch.index);
  if (between.split(/\s+/).filter(Boolean).length > 6) return false;
  const qualifier = sentence.slice(Math.max(0, subjectMatch.index - 18), stateMatch.index);
  return !/\b(?:if|whether|could|can|may|might|would|should|before|unless)\b/i.test(qualifier);
}

function narrationCommitsState(sentences, subject, definition) {
  let previousSubjectWasPlayer = false;
  for (const sentence of sentences) {
    const explicitlyNamesPlayer = subject.test(sentence);
    const continuesPlayerSubject = previousSubjectWasPlayer && /^\s*(?:he|she|they)\b/i.test(sentence);
    const activeSubject = explicitlyNamesPlayer
      ? subject
      : continuesPlayerSubject
        ? /^\s*(?:he|she|they)\b/i
        : null;
    if (activeSubject && sentenceContainsCommittedState(sentence, activeSubject, definition)) return true;
    previousSubjectWasPlayer = explicitlyNamesPlayer || continuesPlayerSubject;
  }
  return false;
}

function detectPlayerAgencyViolations(narration, playerMessage, world) {
  const violations = [];
  const names = playerCharacterNames(world);
  const subject = subjectPattern(names);
  const sentences = String(narration || '').split(/(?<=[.!?])\s+|\n+/).filter(Boolean);

  for (const definition of internalStates) {
    if (definition.player.test(playerMessage)) continue;
    if (narrationCommitsState(sentences, subject, definition)) {
      violations.push({
        code: `assigned_internal_state:${definition.code}`,
        category: 'player_agency',
        severity: 'high',
        message: 'Narration assigns an internal thought, feeling, belief, or intention to the player character that the player did not supply.',
      });
    }
  }

  for (const definition of voluntaryActions) {
    if (definition.player.test(playerMessage)) continue;
    if (narrationCommitsState(sentences, subject, definition)) {
      violations.push({
        code: `invented_player_choice:${definition.code}`,
        category: 'player_agency',
        severity: 'high',
        message: 'Narration commits a consequential voluntary player-character action that the player did not declare.',
      });
    }
  }

  return violations;
}

function evidenceEntry(kind, label, text, id = '', matchMode = 'phrase') {
  const cleanText = String(text || '').trim();
  if (!cleanText) return null;
  return {
    kind,
    label: String(label || kind || 'private context').trim(),
    text: cleanText,
    id: String(id || '').trim(),
    matchMode,
  };
}

function collectPrivateEvidence(world = {}, loreContext = []) {
  const evidence = [];
  const add = entry => {
    if (entry) evidence.push(entry);
  };
  const playerNames = new Set(playerCharacterNames(world).map(normalizeText));
  const playerKnownFactIds = new Set(
    (world.knowledge || [])
      .filter(item => playerNames.has(normalizeText(item.entity)) && !isPrivateVisibility(item.visibility))
      .map(item => item.factId)
      .filter(Boolean),
  );

  for (const chunk of loreContext) {
    if (chunk?.mayRevealToPlayer === true || !isPrivateVisibility(chunk?.visibility)) continue;
    add(evidenceEntry('private_lore', chunk.title || chunk.sourceTitle || 'private lore', chunk.content, chunk.id));
  }

  for (const fact of world.facts || []) {
    if (!isPrivateVisibility(fact?.visibility) || playerKnownFactIds.has(fact.id)) continue;
    add(evidenceEntry('private_fact', `${fact.subject || 'Unknown'} ${fact.predicate || 'fact'}`, fact.content, fact.id));
  }

  for (const item of world.knowledge || []) {
    if (!isPrivateVisibility(item?.visibility) && !isPrivateVisibility(item?.factVisibility)) continue;
    if (playerNames.has(normalizeText(item.entity)) && !isPrivateVisibility(item.visibility)) continue;
    add(evidenceEntry('private_knowledge', `${item.entity || 'Unknown'} knowledge`, item.content, item.id || item.factId));
  }

  for (const item of world.planningItems || []) {
    if (!isPrivateVisibility(item?.visibility)) continue;
    for (const text of compactStrings([
      item.title,
      item.summary,
      item.tone,
      item.dramaticQuestion,
      item.clues,
      item.hooks,
    ])) {
      add(evidenceEntry('private_planning', item.title || item.kind || 'private planning', text, item.id));
    }
  }

  for (const actor of world.actors || []) {
    const profile = actor?.metadata?.intentProfile;
    if (!profile || actor.type === 'player-character' || profile.visibility === 'player') continue;
    for (const text of compactStrings([
      profile.motivation,
      profile.currentPlan,
      profile.goals,
      profile.fears,
      profile.leverage,
      profile.boundaries,
      profile.nextMoves,
      profile.secrets,
      profile.notes,
    ])) {
      add(evidenceEntry('private_npc_intent', `${actor.name || 'NPC'} intent`, text, actor.id));
    }
  }

  for (const memory of world.relationshipMemories || []) {
    if (!isPrivateVisibility(memory?.visibility)) continue;
    for (const text of compactStrings([
      memory.currentFeeling,
      memory.reason,
      memory.debts,
      memory.promises,
      memory.leverage,
      memory.boundaries,
      memory.notes,
    ])) {
      add(evidenceEntry(
        'private_relationship_memory',
        `${memory.source || 'NPC'} relationship memory`,
        text,
        memory.id,
      ));
    }
  }

  const scene = world.sceneState || {};
  for (const participant of scene.participants || []) {
    const hiddenFromPlayer = (participant.hiddenFrom || [])
      .some(name => playerNames.has(normalizeText(name)));
    if (participant.visibility !== 'gm' && !hiddenFromPlayer) continue;
    add(evidenceEntry('hidden_participant', `${participant.name || 'hidden participant'} presence`, participant.name, '', 'name'));
    for (const alias of participant.aliases || []) {
      add(evidenceEntry('hidden_participant', `${participant.name || 'hidden participant'} alias`, alias, '', 'name'));
    }
    for (const text of compactStrings([participant.zone, participant.position, participant.activity])) {
      add(evidenceEntry('hidden_participant_detail', `${participant.name || 'hidden participant'} detail`, text));
    }
  }

  for (const route of scene.routes || []) {
    const knownByPlayer = (route.knownBy || []).some(name => playerNames.has(normalizeText(name)));
    if (route.visibility !== 'gm' || knownByPlayer) continue;
    for (const text of compactStrings([route.name, route.from, route.to, route.status, route.details])) {
      add(evidenceEntry('hidden_route', route.name || 'hidden route', text));
    }
  }

  for (const note of scene.gmNotes || []) {
    add(evidenceEntry('private_scene_note', 'scene GM note', note));
  }

  return evidence;
}

function containsTokenSequence(haystackTokens, needleTokens) {
  if (!needleTokens.length || needleTokens.length > haystackTokens.length) return false;
  for (let index = 0; index <= haystackTokens.length - needleTokens.length; index += 1) {
    if (needleTokens.every((token, offset) => haystackTokens[index + offset] === token)) return true;
  }
  return false;
}

function evidenceAppearsInNarration(narration, evidence) {
  const normalizedNarration = normalizeText(narration);
  const normalizedEvidence = normalizeText(evidence.text);
  if (!normalizedNarration || !normalizedEvidence) return false;
  if (evidence.matchMode === 'name') {
    return normalizedEvidence.length >= 3 && new RegExp(`\\b${normalizedEvidence.replace(/ /g, '\\s+')}\\b`, 'i').test(normalizedNarration);
  }
  if (normalizedEvidence.length >= 12 && normalizedNarration.includes(normalizedEvidence)) return true;

  const narrationTokens = significantTokens(narration);
  const privateTokens = significantTokens(evidence.text);
  if (privateTokens.length < 4) return false;
  const windowSize = Math.min(5, privateTokens.length);
  for (let index = 0; index <= privateTokens.length - windowSize; index += 1) {
    if (containsTokenSequence(narrationTokens, privateTokens.slice(index, index + windowSize))) return true;
  }
  return false;
}

function detectPrivateContextViolations(narration, world, loreContext) {
  return collectPrivateEvidence(world, loreContext)
    .filter(evidence => evidenceAppearsInNarration(narration, evidence))
    .map(evidence => ({
      code: `private_context_leak:${evidence.kind}`,
      category: 'secret_leakage',
      severity: 'critical',
      sourceKind: evidence.kind,
      sourceId: evidence.id || undefined,
      sourceLabel: evidence.label,
      message: 'Narration exposes private Storyteller context that is not established as player-visible knowledge.',
    }));
}

function deduplicateViolations(violations) {
  const seen = new Set();
  return violations.filter(violation => {
    const key = `${violation.code}:${violation.sourceKind || ''}:${violation.sourceId || ''}:${violation.sourceLabel || ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function validatePlayerFacingNarration({
  director,
  playerMessage = '',
  world = {},
  loreContext = [],
} = {}) {
  const narration = director?.narration || '';
  const violations = deduplicateViolations([
    ...detectPlayerAgencyViolations(narration, playerMessage, world),
    ...detectPrivateContextViolations(narration, world, loreContext),
  ]);
  return {
    valid: violations.length === 0,
    violationCount: violations.length,
    violations,
  };
}

export function narrationGuardRepairReason(validation = {}) {
  const violations = Array.isArray(validation.violations) ? validation.violations : [];
  const categories = [...new Set(violations.map(item => item.category).filter(Boolean))];
  return [
    'Player-facing narration safety validation failed.',
    categories.includes('player_agency')
      ? 'Do not decide voluntary actions or assign thoughts, feelings, beliefs, intentions, or conclusions to the player character unless the player explicitly supplied them.'
      : '',
    categories.includes('secret_leakage')
      ? 'Remove private lore, hidden participants or routes, GM-only facts, private NPC intent, and private relationship memory. Let hidden context shape NPC behavior only through observable action or dialogue.'
      : '',
    'Preserve the response kind and any already-required mechanic. Return a corrected Director JSON object with only player-safe narration and justified updates.',
  ].filter(Boolean).join(' ');
}

export function safeDirectorFallback(director = {}) {
  const base = {
    ...director,
    narration: director.kind === 'roll_required' || director.kind === 'rouse_check_required'
      ? 'Your attempt reaches an uncertain point. Resolve the requested mechanic before the fiction continues.'
      : 'The situation responds to your attempt, but the Storyteller withholds the unsafe continuation. Restate what your character does next or ask the GM to review this turn.',
    memoryDelta: 'A generated continuation was withheld by the player-facing narration safety guard.',
    updates: [],
  };
  return base;
}

export function narrationValidationReport({
  status,
  initialValidation,
  finalValidation,
  repairAttempted = false,
} = {}) {
  const sanitize = validation => ({
    valid: Boolean(validation?.valid),
    violationCount: Number(validation?.violationCount || 0),
    violations: (validation?.violations || []).map(violation => ({
      code: violation.code,
      category: violation.category,
      severity: violation.severity,
      sourceKind: violation.sourceKind,
      sourceId: violation.sourceId,
      sourceLabel: violation.sourceLabel,
      message: violation.message,
    })),
  });
  return {
    status,
    repairAttempted,
    initial: sanitize(initialValidation),
    final: sanitize(finalValidation),
  };
}
