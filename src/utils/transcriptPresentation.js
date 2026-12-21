export const transcriptEventKinds = Object.freeze({
  STORYTELLER: 'storyteller',
  PLAYER: 'player',
  SYSTEM: 'system',
  PENDING: 'pending',
  FAILED: 'failed',
});

export function getTranscriptPresentation(message = {}) {
  const isPlayer = message.role === 'player' || message.sender === 'Player';
  const isSystem = message.role === 'system' || message.sender === 'System';
  const isPending = message.status === 'pending';
  const isFailed = message.status === 'failed';
  const kind = isFailed
    ? transcriptEventKinds.FAILED
    : isPending
      ? transcriptEventKinds.PENDING
      : isSystem
        ? transcriptEventKinds.SYSTEM
        : isPlayer
          ? transcriptEventKinds.PLAYER
          : transcriptEventKinds.STORYTELLER;

  return {
    kind,
    label: isPending ? 'Action pending' : message.sender || (isSystem ? 'System' : 'Storyteller'),
    className: [
      'story-transcript-event',
      isPlayer ? 'story-transcript-event--player' : '',
      isSystem ? 'story-transcript-event--system' : '',
      isPending ? 'story-transcript-event--pending' : '',
      isFailed ? 'story-transcript-event--failed' : '',
    ].filter(Boolean).join(' '),
  };
}
