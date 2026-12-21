function compactString(value, max = 160) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
}

function modifierApplies(modifier, domain) {
  const scope = compactString(modifier?.scope, 40).toLowerCase() || 'all';
  return scope === 'all' || scope === domain;
}

export function applyScopedPoolModifiers({
  poolDescription,
  effects = [],
  resolveDomain = () => 'all',
} = {}) {
  const domain = resolveDomain(poolDescription);
  const applied = [];

  for (const effect of effects) {
    if (effect?.status !== 'active') continue;
    for (const modifier of Array.isArray(effect.modifiers) ? effect.modifiers : []) {
      const value = Number(modifier?.value);
      if (!Number.isInteger(value) || value === 0 || !modifierApplies(modifier, domain)) continue;
      applied.push({
        effectId: effect.id,
        effectName: effect.name,
        scope: compactString(modifier.scope, 40).toLowerCase() || 'all',
        value,
        reason: compactString(modifier.reason || effect.description || effect.name, 240),
      });
    }
  }

  return {
    domain,
    totalModifier: applied.reduce((total, modifier) => total + modifier.value, 0),
    applied,
  };
}

export function applyAllPoolModifiers(input = {}) {
  return applyScopedPoolModifiers({
    ...input,
    resolveDomain: () => 'all',
  });
}
