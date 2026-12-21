import { getTranscriptPresentation } from '../utils/transcriptPresentation';

function TranscriptEvent({ message, onRetry, retrying }) {
  const presentation = getTranscriptPresentation(message);

  return (
    <article className={presentation.className} data-event-kind={presentation.kind}>
      <strong className="story-transcript-event__label">{presentation.label}</strong>
      <p className="story-transcript-event__prose">{message.text}</p>
      {message.status === 'pending' && <span className="story-transcript-event__status">Waiting for the Storyteller…</span>}
      {message.status === 'failed' && (
        <div className="story-transcript-event__failure">
          <span className="story-transcript-event__status story-transcript-event__status--failed">
            This turn did not complete. The campaign was left unchanged.
          </span>
          <button type="button" onClick={() => onRetry?.(message)} disabled={retrying}>
            {retrying ? 'Retrying…' : 'Retry turn'}
          </button>
        </div>
      )}
    </article>
  );
}

const progressStages = [
  ['retrieving_context', 'Context'],
  ['checking_mechanics', 'Mechanics'],
  ['directing_scene', 'Direction'],
  ['validating_consequences', 'Validation'],
  ['saving_turn', 'Save'],
];

function TurnProgress({ progress, onCancel }) {
  const activeIndex = Math.max(0, progressStages.findIndex(([stage]) => stage === progress?.stage));
  const cancelling = progress?.status === 'cancelling';
  return (
    <section className="story-turn-progress" data-event-kind="system" role="status" aria-label="Storyteller turn progress">
      <div className="story-turn-progress__heading">
        <div>
          <p>Storyteller working</p>
          <strong>{progress?.stageLabel || 'Preparing the next beat'}</strong>
        </div>
        <button type="button" onClick={onCancel} disabled={cancelling}>
          {cancelling ? 'Cancelling…' : 'Cancel turn'}
        </button>
      </div>
      <ol aria-label="Turn stages">
        {progressStages.map(([stage, label], index) => (
          <li key={stage} className={index < activeIndex ? 'is-complete' : index === activeIndex ? 'is-active' : ''}>
            <span aria-hidden="true" />{label}
          </li>
        ))}
      </ol>
      <small>Cancellation leaves world state unchanged. Provider usage may still be billed if generation already began.</small>
    </section>
  );
}

export default function StoryStage({ messages, loading, progress, onCancel, onRetry, endRef, children }) {
  return (
    <div id="story-stage" className="story-stage" role="log" aria-live="polite" aria-busy={loading}>
      {!messages.length && !loading && (
        <div className="story-stage__empty">
          <p>The table is quiet.</p>
          <span>Tell the Storyteller how the session begins.</span>
        </div>
      )}
      {messages.map((message, index) => (
        <TranscriptEvent key={message.id || index} message={message} onRetry={onRetry} retrying={loading} />
      ))}
      {children}
      {loading && progress ? <TurnProgress progress={progress} onCancel={onCancel} /> : loading && (
        <div className="story-stage__thinking" data-event-kind="system" role="status">
          <span aria-hidden="true" />
          <p>Storyteller is shaping the next beat…</p>
        </div>
      )}
      <div ref={endRef} />
    </div>
  );
}
