const toFiniteNumber = (value, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export const clampTrackerValue = (value, max) => {
  const safeMax = Math.max(1, Math.round(toFiniteNumber(max, 1)));
  return Math.min(safeMax, Math.max(0, Math.round(toFiniteNumber(value))));
};

export const buildRatingSegments = (value, max = 5) => {
  const safeMax = Math.max(1, Math.round(toFiniteNumber(max, 5)));
  const filled = clampTrackerValue(value, safeMax);
  return Array.from({ length: safeMax }, (_, index) => index < filled ? 'filled' : 'empty');
};

export const buildDamageSegments = ({ max, superficial = 0, aggravated = 0 }) => {
  const safeMax = Math.max(1, Math.round(toFiniteNumber(max, 1)));
  const safeAggravated = clampTrackerValue(aggravated, safeMax);
  const remaining = Math.max(0, safeMax - safeAggravated);
  const safeSuperficial = Math.min(remaining, Math.max(0, Math.round(toFiniteNumber(superficial))));
  const totalDamage = safeAggravated + safeSuperficial;

  return Array.from({ length: safeMax }, (_, index) => {
    if (index < safeAggravated) return 'aggravated';
    if (index < totalDamage) return 'superficial';
    return 'empty';
  });
};

export const characterIdentityLine = (actor, sheet = actor?.sheetSummary || {}) => {
  const identity = sheet?.identity || {};
  return [
    identity.clan,
    identity.predatorType,
    identity.generation ? `Gen ${identity.generation}` : '',
    identity.bloodPotency ? `BP ${identity.bloodPotency}` : '',
  ].filter(Boolean).join(' / ') || actor?.type || 'Character record';
};
