const groups = [
  { id: 'attention', label: 'Attention', target: 'director-attention', description: 'Unresolved continuity, validation, planning, and generation issues.' },
  { id: 'scene', label: 'Scene', target: 'director-scene', description: 'Current location, zones, routes, participants, and manual scene override.' },
  { id: 'pressure', label: 'Pressure', target: 'director-pressure', description: 'Clocks, agendas, escalation, visibility, and consequences.' },
  { id: 'characters', label: 'Characters', target: 'director-characters', description: 'Resources, dossiers, relationship memory, and NPC intent.' },
  { id: 'knowledge', label: 'Knowledge', target: 'director-knowledge', description: 'Established facts, who knows them, confidence, secrets, and reveals.' },
  { id: 'planning', label: 'Planning', target: 'director-planning', description: 'Flexible prep, scenes, clues, encounters, and campaign material.' },
  { id: 'advancement', label: 'Advancement', target: 'director-advancement', description: 'Manual time passage and reviewed between-session world updates.', dangerous: true },
  { id: 'audit', label: 'Audit', target: 'director-audit', description: 'Session journal, consequence trail, model telemetry, and source records.' },
];

export default function DirectorCommandBar({ currentTime, scene, counts = {}, loading, error, lastChange, activeGroup, onSelectGroup }) {
  const selectGroup = group => {
    onSelectGroup(group.id);
    window.requestAnimationFrame(() => document.getElementById(group.target)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  return (
    <section className="director-command" aria-label="Director control groups">
      <header className="director-command__hero">
        <div>
          <p>Story control</p>
          <h2>Director Console</h2>
          <span>Recorded campaign state and deliberate overrides—not private model reasoning.</span>
        </div>
        <div className="director-command__status">
          <span data-active={loading || undefined}>{loading ? 'Saving changes' : 'Console ready'}</span>
          <strong>{currentTime || 'Campaign time unknown'}</strong>
          <small>{scene?.location || 'No active scene'}</small>
        </div>
      </header>
      <div className="director-command__warning">
        <strong>Deliberate control</strong>
        <span>Changes here can alter durable campaign state. Editors keep local changes until Save; review visibility, scope, and proposed updates before committing.</span>
      </div>
      {(error || lastChange) && <div className="director-command__feedback" role={error ? 'alert' : 'status'} data-error={error || undefined}><strong>{error ? 'Action needs attention' : 'Latest recorded change'}</strong><span>{error || lastChange}</span></div>}
      <nav className="director-command__groups" aria-label="Jump to Director group">
        {groups.map(group => (
          <button key={group.id} type="button" aria-current={activeGroup === group.id ? 'page' : undefined} data-danger={group.dangerous || undefined} onClick={() => selectGroup(group)}>
            <span>{group.label}</span>
            <strong>{counts[group.id] ?? 0}</strong>
            <small>{group.description}</small>
          </button>
        ))}
      </nav>
    </section>
  );
}
