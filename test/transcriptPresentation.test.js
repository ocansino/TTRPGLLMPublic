import test from 'node:test';
import assert from 'node:assert/strict';
import { getTranscriptPresentation, transcriptEventKinds } from '../src/utils/transcriptPresentation.js';

test('classifies player transcript events', () => {
  const presentation = getTranscriptPresentation({ sender: 'Player', text: 'I open the door.' });

  assert.equal(presentation.kind, transcriptEventKinds.PLAYER);
  assert.match(presentation.className, /story-transcript-event--player/);
});

test('classifies storyteller transcript events', () => {
  const presentation = getTranscriptPresentation({ sender: 'Storyteller', text: 'The door opens.' });

  assert.equal(presentation.kind, transcriptEventKinds.STORYTELLER);
  assert.doesNotMatch(presentation.className, /story-transcript-event--player/);
});

test('failed events retain failure presentation regardless of sender', () => {
  const presentation = getTranscriptPresentation({ sender: 'Player', status: 'failed' });

  assert.equal(presentation.kind, transcriptEventKinds.FAILED);
  assert.match(presentation.className, /story-transcript-event--failed/);
});

test('classifies system transcript events', () => {
  const presentation = getTranscriptPresentation({ role: 'system', sender: 'System', text: 'Campaign restored.' });

  assert.equal(presentation.kind, transcriptEventKinds.SYSTEM);
  assert.match(presentation.className, /story-transcript-event--system/);
});

test('pending player actions surface as an in-progress event', () => {
  const presentation = getTranscriptPresentation({ role: 'player', sender: 'Player', status: 'pending' });

  assert.equal(presentation.kind, transcriptEventKinds.PENDING);
  assert.equal(presentation.label, 'Action pending');
  assert.match(presentation.className, /story-transcript-event--pending/);
});
