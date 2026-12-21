const numberOrZero = value => Number.isFinite(Number(value)) ? Number(value) : 0;

export const relationshipTension = memory => {
  const scores = memory?.scores || {};
  const positive = Math.max(0, numberOrZero(scores.trust));
  const pressure = Math.max(0, numberOrZero(scores.concern)) + Math.max(0, numberOrZero(scores.resentment));
  const entanglements = ['debts', 'promises', 'leverage', 'boundaries']
    .reduce((total, key) => total + (Array.isArray(memory?.[key]) ? memory[key].length : 0), 0);
  return { positive, pressure, entanglements, total: positive + pressure + entanglements };
};

export const trackerPercent = (value, max = 6) => {
  const safeMax = Math.max(1, numberOrZero(max) || 1);
  return Math.min(100, Math.max(0, (numberOrZero(value) / safeMax) * 100));
};

export const humanizeWorldKind = value => String(value || 'unknown')
  .replace(/[_-]+/g, ' ')
  .replace(/\b\w/g, letter => letter.toUpperCase());
