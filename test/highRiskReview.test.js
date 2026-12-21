import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyHighRiskTurn, highRiskReviewReport } from '../server/highRiskReview.js';

const world = {
  actors: [{
    name: 'Iris Vale',
    resources: { superficialHealth: 3, aggravatedHealth: 1 },
    sheetSummary: { limits: { maxHealth: 6 } },
  }],
  agendas: [{ id: 'agenda-1', name: 'The Sheriff Closes In', pressure: 5 }],
  facts: [{
    subject: 'Nora',
    predicate: 'true_loyalty',
    content: 'Nora serves the Sheriff.',
    visibility: 'gm',
  }],
  sceneState: { location: 'The Chantry' },
};

test('classifies consequential state changes that require GM review', () => {
  const risks = classifyHighRiskTurn({
    storytellerReply: 'Iris Vale falls into torpor.',
    world,
    acceptedUpdates: [
      { type: 'character_state', actor: 'Iris Vale', superficialHealthDelta: 2, aggravatedHealthDelta: 0, reason: 'The attack incapacitates him.' },
      { type: 'moral_consequence', actor: 'Iris Vale', stainsDelta: 2, humanityDelta: 0 },
      { type: 'feeding', actor: 'Iris Vale', drainsVessel: true },
      { type: 'agenda', agendaId: 'agenda-1', name: 'The Sheriff Closes In', pressureDelta: 1 },
      {
        type: 'fact',
        subjectRef: { name: 'Nora' },
        predicate: 'true_loyalty',
        content: 'Nora serves the Sheriff.',
        visibility: 'player',
      },
      { type: 'scene_state', location: 'The Prince’s Court' },
    ],
  });

  assert.deepEqual(risks.map(risk => risk.type), [
    'character_fate',
    'moral_consequence',
    'lethal_feeding',
    'agenda_consequence',
    'private_fact_revelation',
    'major_scene_transition',
  ]);
});

test('routine updates do not trigger review', () => {
  const risks = classifyHighRiskTurn({
    storytellerReply: 'The rain grows heavier.',
    world,
    acceptedUpdates: [
      { type: 'event', summary: 'Rain intensifies.' },
      { type: 'agenda', agendaId: 'agenda-1', name: 'The Sheriff Closes In', pressureDelta: 0, currentStep: 'Watching.' },
      { type: 'scene_state', location: 'The Chantry', summary: 'Rain taps the windows.' },
    ],
  });
  assert.deepEqual(risks, []);
  assert.deepEqual(highRiskReviewReport({ enabled: true, risks }), {
    enabled: true,
    required: false,
    status: 'not_required',
    risks: [],
  });
});
