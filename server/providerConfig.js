const splitModels = (value, fallback) => {
  const configured = String(value || '')
    .split(',')
    .map(model => model.trim())
    .filter(Boolean);
  return [...new Set(configured.length ? configured : fallback)];
};

const configuredProviders = {
  gemini: {
    label: 'Gemini',
    defaultModel: process.env.STORYTELLER_GEMINI_MODEL || 'gemini-3.1-flash-lite',
    models: splitModels(process.env.STORYTELLER_GEMINI_MODELS, ['gemini-3.1-flash-lite']),
    pricing: {},
  },
  openai: {
    label: 'OpenAI',
    defaultModel: process.env.STORYTELLER_OPENAI_MODEL || 'gpt-5.4-mini',
    models: splitModels(process.env.STORYTELLER_OPENAI_MODELS, ['gpt-5.4-mini']),
    pricing: {
      'gpt-5.4-mini': { input: 0.75, cachedInput: 0.075, output: 4.50 },
    },
  },
};

for (const provider of Object.values(configuredProviders)) {
  if (!provider.models.includes(provider.defaultModel)) provider.models.unshift(provider.defaultModel);
}

export function providerCatalog({ includeDeterministic = false, availability = {} } = {}) {
  const providers = Object.entries(configuredProviders).map(([id, config]) => ({
    id,
    label: config.label,
    available: Boolean(availability[id]),
    defaultModel: config.defaultModel,
    models: config.models.map(id => ({
      id,
      label: id,
      costEstimateAvailable: Boolean(config.pricing[id]),
    })),
  }));
  if (includeDeterministic) {
    providers.push({
      id: 'deterministic',
      label: 'Deterministic test provider',
      available: true,
      defaultModel: 'deterministic-director-v1',
      models: [{ id: 'deterministic-director-v1', label: 'deterministic-director-v1', costEstimateAvailable: false }],
    });
  }
  return providers;
}

export function getDefaultModel(provider) {
  if (provider === 'deterministic') return 'deterministic-director-v1';
  return configuredProviders[provider]?.defaultModel || null;
}

export function resolveProviderModel(provider, requestedModel) {
  const defaultModel = getDefaultModel(provider);
  if (!defaultModel) return null;
  const models = provider === 'deterministic'
    ? [defaultModel]
    : configuredProviders[provider].models;
  const model = String(requestedModel || defaultModel).trim();
  return models.includes(model) ? model : null;
}

export function getModelPricing(provider, model) {
  return configuredProviders[provider]?.pricing?.[model] || null;
}
