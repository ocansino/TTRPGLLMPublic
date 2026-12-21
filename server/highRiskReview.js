const fatalStatePattern = /\b(dead|death|dies|died|dying|killed|slain|torpor|torpid|final death)\b/i;

function compactRisk(type, title, reason, updates) {
  return {
    type,
    title,
    reason,
    updateTypes: [...new Set(updates.map(update => update.type).filter(Boolean))],
  };
}

function actorForUpdate(world, update) {
  const actorName = String(update.actor || update.actorRef?.name || '').toLowerCase();
  return (world?.actors || []).find(actor => String(actor.name || '').toLowerCase() === actorName);
}

function reachesIncapacitatingDamage(world, update) {
  if (update.type !== 'character_state') return false;
  const actor = actorForUpdate(world, update);
  if (!actor?.resources) return false;
  const maximum = Number(actor.sheetSummary?.limits?.maxHealth);
  if (!Number.isFinite(maximum) || maximum < 1) return false;
  const superficial = Number(actor.resources.superficialHealth || 0) + Number(update.superficialHealthDelta || 0);
  const aggravated = Number(actor.resources.aggravatedHealth || 0) + Number(update.aggravatedHealthDelta || 0);
  return superficial + aggravated >= maximum;
}

function reachesAgendaConsequence(world, update) {
  if (update.type !== 'agenda') return false;
  const agenda = (world?.agendas || []).find(item => item.id === update.agendaId || item.name === update.name);
  if (!agenda) return false;
  const before = Number(agenda.pressure || 0);
  const after = Math.max(0, Math.min(6, before + Number(update.pressureDelta || 0)));
  return after >= 6 && before < 6;
}

function revealsPrivateFact(world, update) {
  if (update.type !== 'fact' || (update.visibility !== 'player' && update.knowledgeVisibility !== 'player')) {
    return false;
  }
  const subject = String(update.subjectRef?.name || update.subject || '').toLowerCase();
  const predicate = String(update.predicate || '').toLowerCase();
  const content = String(update.content || '').toLowerCase();
  return (world?.facts || []).some(fact => (
    fact.visibility !== 'player'
    && String(fact.subject || '').toLowerCase() === subject
    && String(fact.predicate || '').toLowerCase() === predicate
    && String(fact.content || '').toLowerCase() === content
  ));
}

function changesSceneLocation(world, update) {
  if (update.type !== 'scene_state' || !update.location) return false;
  const before = String(world?.sceneState?.location || '').trim().toLowerCase();
  const after = String(update.location || '').trim().toLowerCase();
  return Boolean(after && before !== after);
}

export function classifyHighRiskTurn({ storytellerReply = '', acceptedUpdates = [], world = {} } = {}) {
  const updates = Array.isArray(acceptedUpdates) ? acceptedUpdates : [];
  const risks = [];
  const fatalUpdates = updates.filter(update => (
    reachesIncapacitatingDamage(world, update)
    || fatalStatePattern.test(String(update.reason || update.summary || ''))
  ));
  if (fatalStatePattern.test(storytellerReply) || fatalUpdates.length) {
    risks.push(compactRisk(
      'character_fate',
      'Character death or torpor',
      'The proposed turn may incapacitate, kill, or place a character in torpor.',
      fatalUpdates,
    ));
  }

  const moralUpdates = updates.filter(update => (
    update.type === 'moral_consequence'
    && (Number(update.humanityDelta || 0) < 0 || Number(update.stainsDelta || 0) >= 2)
  ));
  if (moralUpdates.length) {
    risks.push(compactRisk(
      'moral_consequence',
      'Major moral consequence',
      'The proposed turn includes Humanity loss or two or more Stains.',
      moralUpdates,
    ));
  }

  const lethalFeeding = updates.filter(update => update.type === 'feeding' && update.drainsVessel === true);
  if (lethalFeeding.length) {
    risks.push(compactRisk(
      'lethal_feeding',
      'Lethal feeding',
      'The proposed feeding outcome drains a vessel and may kill them.',
      lethalFeeding,
    ));
  }

  const triggeredAgendas = updates.filter(update => reachesAgendaConsequence(world, update));
  if (triggeredAgendas.length) {
    risks.push(compactRisk(
      'agenda_consequence',
      'Agenda consequence triggered',
      'The proposed pressure change crosses an agenda into its triggered consequence.',
      triggeredAgendas,
    ));
  }

  const revealedFacts = updates.filter(update => revealsPrivateFact(world, update));
  if (revealedFacts.length) {
    risks.push(compactRisk(
      'private_fact_revelation',
      'Private fact revealed',
      'The proposed turn changes an existing private fact into player-visible knowledge.',
      revealedFacts,
    ));
  }

  const sceneTransitions = updates.filter(update => changesSceneLocation(world, update));
  if (sceneTransitions.length) {
    risks.push(compactRisk(
      'major_scene_transition',
      'Major scene transition',
      'The proposed turn moves play to a different location.',
      sceneTransitions,
    ));
  }

  return risks;
}

export function highRiskReviewReport({ enabled = false, risks = [], status } = {}) {
  const required = Boolean(enabled && risks.length);
  return {
    enabled: Boolean(enabled),
    required,
    status: status || (required ? 'pending' : 'not_required'),
    risks,
  };
}
