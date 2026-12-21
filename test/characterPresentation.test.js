import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDamageSegments,
  buildRatingSegments,
  characterIdentityLine,
  clampTrackerValue,
} from '../src/utils/characterPresentation.js';

test('rating trackers clamp imported values to their configured maximum', () => {
  assert.equal(clampTrackerValue(8, 5), 5);
  assert.deepEqual(buildRatingSegments(3, 5), ['filled', 'filled', 'filled', 'empty', 'empty']);
});

test('damage trackers distinguish aggravated and superficial damage', () => {
  assert.deepEqual(buildDamageSegments({ max: 6, superficial: 2, aggravated: 1 }), [
    'aggravated',
    'superficial',
    'superficial',
    'empty',
    'empty',
    'empty',
  ]);
  assert.deepEqual(buildDamageSegments({ max: 3, superficial: 4, aggravated: 3 }), [
    'aggravated',
    'aggravated',
    'aggravated',
  ]);
});

test('character identity uses sheet terms when present and remains generic otherwise', () => {
  assert.equal(characterIdentityLine({ type: 'player-character' }, {}), 'player-character');
  assert.equal(characterIdentityLine({}, { identity: { clan: 'Tremere', generation: 11 } }), 'Tremere / Gen 11');
});
