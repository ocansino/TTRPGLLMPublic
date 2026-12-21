import { lastSignalStarter } from '../../demo/lastSignal.js';

const minimalStarter = {
  id: 'minimal',
  defaultName: 'Untitled Chronicle',
  initialTime: '2026-01-01T20:00:00+00:00',
  seedSummary: 'Initial campaign world created with the minimal starter.',
  playerName: 'Player Character',
  initialHunger: 1,
  starterTraits: [
    ['attribute', 'Wits', 2],
    ['skill', 'Awareness', 2],
  ],
  loreSources: [],
  entities: [['player-character', 'Player Character', { role: 'player character' }]],
  relationships: [],
  facts: [],
  clocks: [],
  relationshipMemories: [],
  agendas: [],
};

const starters = new Map([minimalStarter, lastSignalStarter].map(starter => [starter.id, starter]));
export const defaultStarterId = minimalStarter.id;

export function getCampaignStarter(id = defaultStarterId) {
  const starter = starters.get(id);
  if (!starter) throw new Error('Unsupported campaign starter profile.');
  return starter;
}

export const sharedLoreSources = [
  ['core-storyteller', 'public/lore/templates/core-storyteller.txt', 'shared-template'],
  ['table-style', 'public/lore/templates/table-style.txt', 'shared-template'],
  ['source-priority', 'public/lore/templates/source-priority.txt', 'shared-template'],
  ['scene-discipline', 'public/lore/templates/scene-discipline.txt', 'shared-template'],
  ['vampire-system', 'public/lore/templates/systems/vampire-the-masquerade-5th.txt', 'game-template'],
  ['vampire-genre', 'public/lore/templates/genres/vampire-gothic-punk.txt', 'game-template'],
  ['vampire-game', 'public/lore/templates/games/vampire-the-masquerade-5th.txt', 'game-template'],
];
