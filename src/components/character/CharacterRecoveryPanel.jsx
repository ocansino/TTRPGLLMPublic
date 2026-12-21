import { useEffect, useState } from 'react';

const actionLabel = option => {
  if (option.kind === 'session_willpower') return `Recover ${option.amount} superficial Willpower`;
  if (option.kind === 'desire_willpower') return 'Confirm Desire (+1 superficial)';
  if (option.kind === 'ambition_willpower') return 'Confirm Ambition (+1 aggravated)';
  if (option.kind === 'superficial_health') return `Begin 1 Rouse check (mend ${option.amount})`;
  if (option.kind === 'aggravated_health') return 'Begin 3 Rouse checks';
  return 'Recover';
};

export default function CharacterRecoveryPanel({
  actor,
  disabled = false,
  pending = false,
  onRecoverWillpower = () => {},
  onMendSuperficialHealth = () => {},
  onMendAggravatedHealth = () => {},
}) {
  const [reasons, setReasons] = useState({});
  const options = actor?.recovery?.options || [];

  useEffect(() => {
    setReasons({});
  }, [actor?.id, actor?.recovery?.sessionId, actor?.recovery?.nightKey]);

  if (!options.length) return null;

  const act = option => {
    if (option.kind === 'superficial_health') {
      onMendSuperficialHealth();
      return;
    }
    if (option.kind === 'aggravated_health') {
      onMendAggravatedHealth();
      return;
    }
    onRecoverWillpower(option.kind, reasons[option.kind]?.trim() || '');
  };

  return (
    <section className="character-recovery-panel" aria-label={`${actor?.name || 'Character'} recovery procedures`}>
      <div className="character-recovery-panel__heading">
        <div>
          <p>Rules procedure</p>
          <h3>Recovery</h3>
        </div>
        <span>{actor?.recovery?.nightKey || 'current night'}</span>
      </div>
      <p className="character-recovery-panel__intro">
        Recovery is explicit and auditable. Storyteller-confirmed options require a note; aggravated Health resolves through physical Rouse checks.
      </p>
      <div className="character-recovery-grid">
        {options.map(option => (
          <article key={option.kind} className={`character-recovery-card${option.used ? ' character-recovery-card--used' : ''}`}>
            <header>
              <div>
                <span>{option.limit === 'night' ? 'Once per night' : option.limit === 'session' ? 'Once per session' : 'One action'}</span>
                <h4>{option.label}</h4>
              </div>
              <strong>{option.used ? 'Used' : option.available ? 'Ready' : 'Unavailable'}</strong>
            </header>
            <p>{option.description}</p>
            {option.requiresReason && (
              <label>
                Storyteller confirmation
                <input
                  value={reasons[option.kind] || ''}
                  onChange={event => setReasons(current => ({ ...current, [option.kind]: event.target.value }))}
                  placeholder={option.kind === 'desire_willpower'
                    ? 'How did the character further their Desire?'
                    : 'How did the character further their Ambition?'}
                  aria-label={`${option.label} confirmation`}
                />
              </label>
            )}
            {!option.available && <p className="character-recovery-card__reason">{option.unavailableReason}</p>}
            <button
              type="button"
              className="ui-button ui-button--ghost"
              onClick={() => act(option)}
              disabled={disabled || pending || !option.available || (option.requiresReason && (reasons[option.kind]?.trim().length || 0) < 3)}
            >
              {actionLabel(option)}
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}
