import test from 'node:test';
import assert from 'node:assert/strict';
import { humanizeWorldKind, relationshipTension, trackerPercent } from '../src/utils/worldPresentation.js';

test('relationship tension combines emotional scores and concrete entanglements', () => {
  assert.deepEqual(relationshipTension({
    scores: { trust: 2, concern: 3, resentment: 1 },
    debts: ['A debt'],
    promises: ['A promise'],
  }), { positive: 2, pressure: 4, entanglements: 2, total: 8 });
});

test('tracker percentages clamp invalid and overflowing values', () => {
  assert.equal(trackerPercent(3, 6), 50);
  assert.equal(trackerPercent(12, 6), 100);
  assert.equal(trackerPercent(-2, 6), 0);
});

test('world kinds become readable labels', () => {
  assert.equal(humanizeWorldKind('scene_actor'), 'Scene Actor');
  assert.equal(humanizeWorldKind('gm-override'), 'Gm Override');
});
