import { useEffect, useRef } from 'react';
import { Button, TextArea } from './ui/primitives';

export default function StoryComposer({ value, onChange, onSend, disabled, pendingRoll, pendingReview, pendingBeast, loading }) {
  const inputRef = useRef(null);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
  }, [value]);

  const handleKeyDown = event => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      onSend();
    }
  };

  return (
    <div className="story-composer" aria-label="Player action composer">
      <div className="story-composer__prompt" aria-hidden="true">›</div>
      <TextArea
        ref={inputRef}
        aria-label="Type your message"
        rows={1}
        className="story-composer__input"
        placeholder={pendingReview ? 'Approve or reject the pending turn first.' : pendingRoll ? 'Resolve the pending physical request first.' : pendingBeast ? 'Resolve the Beast trigger first.' : 'What do you do?'}
        value={value}
        onChange={event => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        disabled={disabled}
      />
      <Button variant="primary" className="story-composer__send" onClick={onSend} disabled={disabled}>
        {loading ? 'Thinking' : 'Send'}
      </Button>
      <p className="story-composer__hint">
        {pendingReview ? 'The proposed outcome is paused for GM review.' : pendingRoll ? 'Resolve the highlighted mechanic to continue.' : pendingBeast ? 'The Storyteller must resolve the highlighted Beast trigger.' : 'Enter to send · Shift+Enter for a new line'}
      </p>
    </div>
  );
}
