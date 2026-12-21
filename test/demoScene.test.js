import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveListening } from '../demo/lastSignal.js';
import { resolveV5Roll } from '../server/v5Rules.js';

test('the scripted demo follows the actual V5 roll outcome', () => {
  const success = resolveListening(resolveV5Roll({ normalDice: [8, 7, 4, 2], hungerDice: [5], difficulty: 2 }));
  assert.ok(success.updates.some(update => update.type === 'fact'));
  assert.ok(!success.updates.some(update => update.type === 'clock'));
  const failure = resolveListening(resolveV5Roll({ normalDice: [4, 3, 2, 2], hungerDice: [1], difficulty: 2 }));
  assert.ok(!failure.updates.some(update => update.type === 'fact'));
  assert.ok(failure.updates.some(update => update.type === 'clock'));
  const messy = resolveListening(resolveV5Roll({ normalDice: [10, 7, 4, 2], hungerDice: [10], difficulty: 2 }));
  assert.ok(messy.updates.some(update => update.type === 'fact'));
  assert.ok(messy.updates.some(update => update.type === 'clock'));
});
