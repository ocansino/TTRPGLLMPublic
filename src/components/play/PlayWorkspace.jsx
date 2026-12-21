export function PlayWorkspace({ context, children }) {
  return (
    <div className="play-workspace">
      <aside className="play-context-column" aria-label="Current scene context">
        {context}
      </aside>
      <section className="play-session-column" aria-label="Live session transcript">
        {children}
      </section>
    </div>
  );
}

function ContextList({ items, empty, tone = 'default' }) {
  return items?.length ? (
    <ul className={`play-context-list play-context-list--${tone}`}>
      {items.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}
    </ul>
  ) : <p className="play-context-empty">{empty}</p>;
}

export function PlayContextRail({
  scene,
  character,
  pressure,
  resourceNotice,
  chapterControl,
  onOpenCharacter,
  onOpenDice,
}) {
  const pressureMax = Math.max(1, Number(pressure?.max) || 6);
  const pressureValue = Math.min(pressureMax, Math.max(0, Number(pressure?.value) || 0));
  const pressurePercent = `${(pressureValue / pressureMax) * 100}%`;

  return (
    <div className="play-context-rail">
      <div className="play-context-rail__heading">
        <p className="play-context-rail__eyebrow">Now playing</p>
        <h3>{scene.location}</h3>
        <time>{scene.time}</time>
      </div>

      <div className="play-context-section">
        <p className="play-context-section__label">Scene</p>
        <p className="play-context-summary">{scene.summary}</p>
        <div className="play-context-chips" aria-label="Present characters">
          {scene.participants.length
            ? scene.participants.map(name => <span key={name}>{name}</span>)
            : <span>No one recorded</span>}
        </div>
      </div>

      {resourceNotice && (
        <div className="play-context-notice" role="status">
          <p>{resourceNotice.heading}</p>
          <strong>{resourceNotice.title}</strong>
          <span>{resourceNotice.body}</span>
        </div>
      )}

      <div className="play-context-section">
        <div className="play-context-section__row">
          <p className="play-context-section__label">Active pressure</p>
          <span>{pressureValue}/{pressureMax}</span>
        </div>
        <p className="play-context-section__title">{pressure?.name || 'The night is quiet'}</p>
        <div className="play-pressure-track" aria-label={`${pressure?.name || 'Pressure'} ${pressureValue} of ${pressureMax}`}>
          <span style={{ width: pressurePercent }} />
        </div>
        {pressure?.summary && <p className="play-context-detail">{pressure.summary}</p>}
      </div>

      <div className="play-context-section">
        <div className="play-context-section__row">
          <div>
            <p className="play-context-section__label">Player character</p>
            <p className="play-context-section__title">{character.name}</p>
          </div>
          <button type="button" className="play-context-link" onClick={onOpenCharacter}>Sheet</button>
        </div>
        {character.subtitle && <p className="play-context-detail">{character.subtitle}</p>}
        <div className="play-resource-grid">
          {character.resources.map(resource => (
            <div key={resource.label} className={`play-resource play-resource--${resource.tone || 'default'}`}>
              <span>{resource.label}</span>
              <strong>{resource.value}</strong>
            </div>
          ))}
        </div>
      </div>

      <details className="play-context-section play-context-section--collapsible">
        <summary>Immediate context</summary>
        <div className="play-context-subsection">
          <p className="play-context-section__label">Visible threats</p>
          <ContextList items={scene.threats} empty="No immediate threat is visible." tone="warning" />
        </div>
        <div className="play-context-subsection">
          <p className="play-context-section__label">Open questions</p>
          <ContextList items={scene.questions} empty="The next move is yours." tone="info" />
        </div>
        <div className="play-context-subsection">
          <p className="play-context-section__label">Recent beats</p>
          <ContextList items={scene.beats} empty="No recent beat recorded." />
        </div>
      </details>

      {chapterControl && <div className="play-context-section play-context-chapter">{chapterControl}</div>}

      <button type="button" className="ui-button ui-button--ghost play-context-dice" onClick={onOpenDice}>
        Open dice tools
      </button>
    </div>
  );
}
