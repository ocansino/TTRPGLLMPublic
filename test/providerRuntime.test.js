import assert from 'node:assert/strict';
import test from 'node:test';
import { getDefaultModel, getModelPricing, providerCatalog, resolveProviderModel } from '../server/providerConfig.js';
import { normalizeHttpError } from '../server/errors.js';

test('provider configuration resolves only compatible configured models', () => {
  assert.equal(resolveProviderModel('openai', getDefaultModel('openai')), getDefaultModel('openai'));
  assert.equal(resolveProviderModel('openai', 'not-configured'), null);
  assert.deepEqual(getModelPricing('openai', 'gpt-5.4-mini'), {
    input: 0.75,
    cachedInput: 0.075,
    output: 4.5,
  });
  const catalog = providerCatalog({ availability: { openai: true } });
  assert.equal(catalog.find(provider => provider.id === 'openai').available, true);
  assert.equal(catalog.find(provider => provider.id === 'gemini').available, false);
});

test('untyped failures are converted into safe validation and database contracts', () => {
  const validation = normalizeHttpError(new Error('Campaign not found.'));
  assert.equal(validation.statusCode, 404);
  assert.equal(validation.code, 'not_found');

  const database = normalizeHttpError(new Error('SQLITE_BUSY: database is locked'));
  assert.equal(database.statusCode, 500);
  assert.equal(database.code, 'database_failure');
  assert.equal(database.category, 'database');
  assert.equal(database.retryable, true);
  assert.doesNotMatch(database.message, /SQLITE_BUSY/);
});
