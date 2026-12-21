import assert from 'node:assert/strict';
import test from 'node:test';
import {
  narrationGuardRepairReason,
  safeDirectorFallback,
  validatePlayerFacingNarration,
} from '../server/narrationGuard.js';

const baseWorld = {
  actors: [
    { id: 'iris', name: 'Iris Vale', type: 'player-character', metadata: {} },
    {
      id: 'nora',
      name: 'Nora',
      type: 'npc',
      metadata: {
        intentProfile: {
          visibility: 'gm',
          currentPlan: 'Delay Iris Vale until the Curator arrives.',
        },
      },
    },
  ],
  facts: [],
  knowledge: [],
  planningItems: [],
  relationshipMemories: [],
  sceneState: {
    participants: [],
    routes: [],
    gmNotes: [],
  },
};

const director = narration => ({
  kind: 'resolved_turn',
  narration,
  memoryDelta: 'Test memory.',
  updates: [],
});

test('narration guard allows observable consequences without taking player control', () => {
  const validation = validatePlayerFacingNarration({
    director: director('The archive door shudders under the pressure, and dust falls from the frame.'),
    playerMessage: 'I shoulder the archive door.',
    world: baseWorld,
  });
  assert.equal(validation.valid, true);
  assert.deepEqual(validation.violations, []);
});

test('narration guard rejects invented choices and internal states', () => {
  const validation = validatePlayerFacingNarration({
    director: director('Iris Vale decides to surrender. He feels relieved as the danger passes.'),
    playerMessage: 'I study the people blocking the exit.',
    world: baseWorld,
  });
  assert.equal(validation.valid, false);
  assert.ok(validation.violations.some(item => item.code === 'assigned_internal_state:decide'));
  assert.ok(validation.violations.some(item => item.code === 'invented_player_choice:surrender'));
  assert.ok(validation.violations.some(item => item.code === 'assigned_internal_state:feel'));
});

test('narration guard permits a consequential choice the player explicitly declared', () => {
  const validation = validatePlayerFacingNarration({
    director: director('Iris Vale agrees to Nora’s condition and leaves the archive behind.'),
    playerMessage: 'I agree to Nora’s condition and leave the archive.',
    world: baseWorld,
  });
  assert.equal(validation.valid, true);
});

test('narration guard catches private lore, hidden participants, and private NPC intent', () => {
  const world = {
    ...baseWorld,
    sceneState: {
      participants: [
        {
          name: 'The Pale Witness',
          visibility: 'gm',
          hiddenFrom: ['Iris Vale'],
          activity: 'photographing Iris Vale through the service hatch',
        },
      ],
      routes: [],
      gmNotes: [],
    },
  };
  const validation = validatePlayerFacingNarration({
    director: director('The Pale Witness watches from the hatch. Nora plans to delay Iris Vale until the Curator arrives. The Curator owns the obsidian key.'),
    playerMessage: 'I inspect the archive door.',
    world,
    loreContext: [
      {
        id: 'private-lore',
        title: 'Obsidian Key',
        visibility: 'gm',
        mayRevealToPlayer: false,
        content: 'The Curator owns the obsidian key.',
      },
    ],
  });
  assert.equal(validation.valid, false);
  assert.ok(validation.violations.some(item => item.sourceKind === 'hidden_participant'));
  assert.ok(validation.violations.some(item => item.sourceKind === 'private_npc_intent'));
  assert.ok(validation.violations.some(item => item.sourceKind === 'private_lore'));
  assert.doesNotMatch(JSON.stringify(validation), /owns the obsidian key/i);
});

test('repair guidance is category-specific and safe fallback strips updates', () => {
  const validation = validatePlayerFacingNarration({
    director: director('Iris Vale decides to confess that the Curator owns the obsidian key.'),
    playerMessage: 'I wait.',
    world: baseWorld,
    loreContext: [
      {
        title: 'Obsidian Key',
        visibility: 'secret',
        mayRevealToPlayer: false,
        content: 'The Curator owns the obsidian key.',
      },
    ],
  });
  const reason = narrationGuardRepairReason(validation);
  assert.match(reason, /do not decide voluntary actions/i);
  assert.match(reason, /remove private lore/i);

  const fallback = safeDirectorFallback({
    kind: 'roll_required',
    narration: 'Unsafe setup.',
    rollRequest: {
      actor: 'Iris Vale',
      label: 'Inspect the archive',
      poolDescription: 'Wits + Awareness',
      totalDice: 5,
      difficulty: 2,
    },
    updates: [{ type: 'event', summary: 'Unsafe update.' }],
  });
  assert.equal(fallback.kind, 'roll_required');
  assert.equal(fallback.rollRequest.label, 'Inspect the archive');
  assert.deepEqual(fallback.updates, []);
  assert.doesNotMatch(fallback.narration, /unsafe setup/i);
});
