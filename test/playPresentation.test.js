import test from 'node:test';
import assert from 'node:assert/strict';
import { compactParticipants, formatCampaignTime } from '../src/utils/playPresentation.js';

test('formats machine campaign timestamps for players', () => {
  const formatted = formatCampaignTime('2026-01-01T22:30:00-08:00', 'en-US');

  assert.match(formatted, /Jan 1, 2026/);
  assert.match(formatted, /10:30 PM/);
  assert.match(formatted, /UTC-08:00/);
});

test('preserves the campaign timestamp offset instead of the host timezone', () => {
  const formatted = formatCampaignTime('2026-01-01T23:45:00+05:30', 'en-US');

  assert.match(formatted, /Jan 1, 2026/);
  assert.match(formatted, /11:45 PM/);
  assert.match(formatted, /UTC\+05:30/);
});

test('preserves invalid campaign time text', () => {
  assert.equal(formatCampaignTime('After midnight'), 'After midnight');
});

test('compacts mixed participant records into names', () => {
  assert.deepEqual(compactParticipants(['Iris Vale', { name: 'Morgan' }, {}, null]), ['Iris Vale', 'Morgan']);
});
