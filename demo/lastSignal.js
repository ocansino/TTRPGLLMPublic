const playerName = 'Iris Vale';
const station = 'Halcyon Station';

export const lastSignalStarter = {
  id: 'last-signal',
  defaultName: 'The Last Signal',
  initialTime: '2026-01-10T23:50:00+00:00',
  opening: 'Ten minutes before midnight, Halcyon Station broadcasts your name over a shuttered platform. A service door stands between you and the control booth. Then you hear something on the other side.\n\nDemo: open Play and type “I listen at the service door.” This short scene uses a scripted Storyteller and real rules resolution.',
  seedSummary: 'The Last Signal demo opened at Halcyon Station.',
  playerName,
  initialHunger: 1,
  starterTraits: [
    ['attribute', 'Wits', 3],
    ['attribute', 'Resolve', 2],
    ['attribute', 'Composure', 2],
    ['attribute', 'Stamina', 2],
    ['skill', 'Awareness', 2],
    ['skill', 'Stealth', 2],
  ],
  loreSources: [],
  entities: [
    ['player-character', playerName, { role: 'night courier', maxHealth: 5, maxWillpower: 4 }],
    ['location', station, { role: 'shuttered transit station' }],
  ],
  relationships: [],
  facts: [[station, 'public_address', 'The station broadcasts announcements after its scheduled shutdown.', 'player', 'demo']],
  clocks: [['Station Attention', 4, 'player', 'Activity at the locked control booth could attract attention.']],
  relationshipMemories: [],
  agendas: [],
};

export const openingScene = {
  location: station,
  summary: 'A closed station announces your name. Find out what is happening beyond the service door.',
  participants: [{ name: playerName, position: 'outside the service door' }],
  openQuestions: ['Who is using the station intercom?'],
};

export function listenAtDoor() {
  return {
    kind: 'roll_required',
    narration: 'The service door hums with the station intercom. Listen closely to separate the sound of the building from whatever is moving inside.',
    rollRequest: { actor: playerName, label: 'Listen at the service door', poolDescription: 'Wits + Awareness', totalDice: 5, difficulty: 2 },
  };
}

export function resolveListening(result) {
  const success = result.outcome === 'success' || result.outcome === 'messy_critical';
  const complication = result.messyCritical || result.bestialFailure;
  const evidence = 'Someone inside is manually replaying the station announcements.';
  const summary = success ? 'Iris identified the source of the station announcements.' : 'The source of the station announcements remains unidentified.';
  return {
    kind: 'resolved_turn',
    narration: [
      success
        ? 'Through the door comes the click of a tape deck, then the same announcement again. Someone is operating the booth.'
        : 'The announcement swallows the smaller sounds. Whoever is beyond the door remains a mystery.',
      ...(complication ? ['The intercom clicks silent. Footsteps stop on the other side of the door.'] : []),
      'End of demo. Open Chronicle to see the saved turn, roll, and consequence.',
    ].join('\n\n'),
    memoryDelta: summary,
    updates: [
      { type: 'event', summary },
      ...(success ? [{ type: 'fact', subject: station, predicate: 'announcement_source', content: evidence, visibility: 'player', knownBy: [playerName], confidence: 'known', knowledgeVisibility: 'player' }] : []),
      ...(!success || complication ? [{ type: 'clock', name: 'Station Attention', delta: 1 }] : []),
    ],
  };
}
