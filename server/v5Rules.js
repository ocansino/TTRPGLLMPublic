function validateDie(value) {
  return Number.isInteger(value) && value >= 0 && value <= 10;
}

function normalizeDie(value) {
  return value === 0 ? 10 : value;
}

export function resolveV5Roll({ normalDice = [], hungerDice = [], difficulty = null }) {
  if (!Array.isArray(normalDice) || !Array.isArray(hungerDice) || !normalDice.every(validateDie) || !hungerDice.every(validateDie)) {
    throw new Error('Dice must be whole numbers from 0 to 10, where 0 is the ten face.');
  }
  if (!Number.isInteger(difficulty) && difficulty !== null) throw new Error('Difficulty must be a whole number.');

  const normalizedNormalDice = normalDice.map(normalizeDie);
  const normalizedHungerDice = hungerDice.map(normalizeDie);
  const dice = [...normalizedNormalDice, ...normalizedHungerDice];
  const tens = dice.filter(die => die === 10).length;
  const hungerTens = normalizedHungerDice.filter(die => die === 10).length;
  const criticalPairs = Math.floor(tens / 2);
  const basicSuccesses = dice.filter(die => die >= 6).length;
  const successes = basicSuccesses + (criticalPairs * 2);
  const messyCritical = criticalPairs > 0 && hungerTens > 0;
  const margin = difficulty === null ? null : successes - difficulty;
  const failed = margin !== null && margin < 0;
  const bestialFailure = failed && normalizedHungerDice.includes(1);

  return {
    normalDice: normalizedNormalDice,
    hungerDice: normalizedHungerDice,
    difficulty,
    dicePool: dice.length,
    successes,
    criticalPairs,
    messyCritical,
    bestialFailure,
    margin,
    outcome: bestialFailure ? 'bestial_failure' : messyCritical ? 'messy_critical' : failed ? 'failure' : 'success',
  };
}

export function resolveRouseCheck({ die }) {
  if (!validateDie(die)) {
    throw new Error('Rouse check die must be a whole number from 0 to 10, where 0 is the ten face.');
  }
  const normalizedDie = normalizeDie(die);
  const success = normalizedDie >= 6;
  return {
    kind: 'rouse_check',
    die: normalizedDie,
    success,
    hungerDelta: success ? 0 : 1,
    outcome: success ? 'success' : 'failure',
  };
}
