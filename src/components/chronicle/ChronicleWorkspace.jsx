import { humanizeWorldKind } from '../../utils/worldPresentation';

const tabs = [
  ['timeline', 'Session timeline'],
  ['notes', 'Campaign notes'],
  ['reports', 'Generated reports'],
  ['consequences', 'Consequences'],
];

const displayTime = value => {
  if (!value) return 'Unknown time';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const eventTone = kind => {
  if (/fail|danger|death/i.test(kind || '')) return 'danger';
  if (/roll|rouse|mechanic/i.test(kind || '')) return 'mechanic';
  if (/consequence|moral|feeding/i.test(kind || '')) return 'consequence';
  if (/scene|world|agenda|clock/i.test(kind || '')) return 'world';
  return 'default';
};

function EmptyState({ children }) {
  return <p className="chronicle-empty">{children}</p>;
}

function ChronicleTabs({ section, onChange, counts }) {
  return (
    <nav className="chronicle-tabs" aria-label="Chronicle views">
      {tabs.map(([id, label]) => <button type="button" key={id} aria-current={section === id ? 'page' : undefined} onClick={() => onChange(id)}><span>{label}</span>{Number.isInteger(counts[id]) && <strong>{counts[id]}</strong>}</button>)}
    </nav>
  );
}

function ChronicleTimeline({ sessions, selectedSession, onSelectSession, onLoadSession, archiveLoading, journal, highlights, timeline, filteredTimeline, filter, kindOptions, onFilterChange, onOpenDirector }) {
  return (
    <div className="chronicle-timeline-layout">
      <aside className="chronicle-session-rail">
        <div className="chronicle-section-heading"><span>Sessions</span><strong>{sessions.length}</strong></div>
        <label>Choose session<select value={selectedSession?.id || ''} onChange={event => onSelectSession(event.target.value)}>{sessions.map(session => <option key={session.id} value={session.id}>Session {session.sequenceNumber}: {session.title || session.status}</option>)}</select></label>
        <button type="button" className="ui-button ui-button--primary" onClick={() => onLoadSession(selectedSession?.id)} disabled={archiveLoading || !selectedSession}>{archiveLoading ? 'Loading…' : 'Load session'}</button>
        <dl className="chronicle-session-meta"><div><dt>Title</dt><dd>{selectedSession?.title || 'No session selected'}</dd></div><div><dt>Status</dt><dd>{selectedSession?.status || 'Unknown'}</dd></div><div><dt>Started</dt><dd>{displayTime(selectedSession?.startedAt)}</dd></div>{selectedSession?.endedAt && <div><dt>Ended</dt><dd>{displayTime(selectedSession.endedAt)}</dd></div>}</dl>
        <div className="chronicle-session-stats"><div><strong>{journal?.messages?.length ?? '—'}</strong><span>Messages</span></div><div><strong>{journal?.rolls?.length ?? '—'}</strong><span>Rolls</span></div><div><strong>{timeline.length || '—'}</strong><span>Events</span></div></div>
        <button type="button" className="ui-button ui-button--ghost" onClick={onOpenDirector}>Open curation</button>
      </aside>

      <div className="chronicle-timeline-main">
        <section className="chronicle-highlight-panel">
          <div className="chronicle-section-heading"><span>High-signal moments</span><strong>{highlights.length}</strong></div>
          <div className="chronicle-highlight-grid">
            {highlights.slice(-6).map(entry => <article key={entry.id} data-tone={eventTone(entry.kind)}><div><span>{humanizeWorldKind(entry.kind)}</span><time>{displayTime(entry.createdAt)}</time></div><p>{entry.displaySummary || entry.summary}</p></article>)}
            {!highlights.length && <EmptyState>{journal ? 'No highlights were detected for this session.' : 'Load a session to reveal its important moments.'}</EmptyState>}
          </div>
        </section>

        <section className="chronicle-event-panel">
          <div className="chronicle-event-toolbar">
            <div><span>Full timeline</span><strong>{filteredTimeline.length}/{timeline.length}</strong></div>
            <label>Type<select value={filter.kind} onChange={event => onFilterChange({ ...filter, kind: event.target.value })}><option value="">All events</option>{kindOptions.map(kind => <option key={kind} value={kind}>{humanizeWorldKind(kind)}</option>)}</select></label>
            <label>Search<input value={filter.query} onChange={event => onFilterChange({ ...filter, query: event.target.value })} placeholder="Character, resource, place…" /></label>
            <button type="button" onClick={() => onFilterChange({ kind: '', query: '' })}>Clear</button>
          </div>
          <div className="chronicle-event-list">
            {filteredTimeline.map(entry => <article key={entry.id} data-tone={eventTone(entry.kind)}><div className="chronicle-event-marker" aria-hidden="true" /><div><header><span>{humanizeWorldKind(entry.kind)}</span><h3>{entry.title || 'Campaign event'}</h3><time>{displayTime(entry.createdAt)}</time></header><p>{entry.displaySummary || entry.summary}</p><div className="chronicle-event-flags">{entry.curation?.important && <span>Important</span>}{entry.curation?.pinned && <span>Pinned</span>}</div></div></article>)}
            {!filteredTimeline.length && <EmptyState>{journal ? 'No timeline entries match these filters.' : 'Load a session to view its timeline.'}</EmptyState>}
          </div>
        </section>
      </div>
    </div>
  );
}

function ChronicleNotes({ notes, allCount, filter, categories, onFilterChange, draft, onDraftChange, onNewNote, onSaveNote, onEditNote, onPinNote, onArchiveNote, disabled }) {
  return (
    <div className="chronicle-notes-layout">
      <section className="chronicle-notes-main">
        <div className="chronicle-filter-bar">
          <div><span>Campaign notes</span><strong>{notes.length}/{allCount}</strong></div>
          <label>Category<select value={filter.category} onChange={event => onFilterChange({ ...filter, category: event.target.value })}><option value="">All categories</option>{categories.map(value => <option key={value} value={value}>{humanizeWorldKind(value)}</option>)}</select></label>
          <label>Visibility<select value={filter.visibility} onChange={event => onFilterChange({ ...filter, visibility: event.target.value })}><option value="">All</option><option value="player">Player</option><option value="gm">GM</option></select></label>
          <label>Status<select value={filter.status} onChange={event => onFilterChange({ ...filter, status: event.target.value })}><option value="">All</option><option value="active">Active</option><option value="archived">Archived</option></select></label>
          <label>Search<input value={filter.query} onChange={event => onFilterChange({ ...filter, query: event.target.value })} placeholder="Search notes and links…" /></label>
          <button type="button" onClick={() => onFilterChange({ category: '', visibility: '', status: 'active', query: '' })}>Clear</button>
        </div>
        <div className="chronicle-note-list">
          {notes.map(note => <article key={note.id} data-pinned={note.pinned || undefined} data-archived={note.status === 'archived' || undefined}><header><div><h3>{note.title}</h3><div className="chronicle-note-tags">{note.pinned && <span>Pinned</span>}<span>{humanizeWorldKind(note.category)}</span><span>{note.visibility}</span>{note.status === 'archived' && <span>Archived</span>}</div></div><time>{displayTime(note.updatedAt)}</time></header>{note.body && <p>{note.body}</p>}{note.relatedEntities?.length > 0 && <div className="chronicle-note-links">{note.relatedEntities.map(entity => <span key={`${note.id}-${entity}`}>{entity}</span>)}</div>}<footer><button type="button" onClick={() => onEditNote(note)}>Edit</button><button type="button" onClick={() => onPinNote(note)} disabled={disabled}>{note.pinned ? 'Unpin' : 'Pin'}</button><button type="button" onClick={() => onArchiveNote(note)} disabled={disabled}>{note.status === 'archived' ? 'Restore' : 'Archive'}</button></footer></article>)}
          {!notes.length && <EmptyState>No notes match the current filters.</EmptyState>}
        </div>
      </section>

      <aside className="chronicle-note-editor">
        <div className="chronicle-section-heading"><span>{draft.id ? 'Edit note' : 'New note'}</span>{draft.id && <button type="button" onClick={onNewNote}>Start new</button>}</div>
        <label>Title<input value={draft.title} onChange={event => onDraftChange({ ...draft, title: event.target.value })} /></label>
        <label>Body<textarea rows={8} value={draft.body} onChange={event => onDraftChange({ ...draft, body: event.target.value })} /></label>
        <div className="chronicle-note-editor__split"><label>Category<select value={draft.category} onChange={event => onDraftChange({ ...draft, category: event.target.value })}>{categories.map(value => <option key={value} value={value}>{humanizeWorldKind(value)}</option>)}</select></label><label>Visibility<select value={draft.visibility} onChange={event => onDraftChange({ ...draft, visibility: event.target.value })}><option value="gm">GM</option><option value="player">Player</option></select></label></div>
        <label>Related entities<textarea rows={4} value={draft.relatedEntitiesText} onChange={event => onDraftChange({ ...draft, relatedEntitiesText: event.target.value })} placeholder={'One entity per line'} /></label>
        <div className="chronicle-note-editor__split"><label className="chronicle-check"><input type="checkbox" checked={draft.pinned} onChange={event => onDraftChange({ ...draft, pinned: event.target.checked })} /> Pin to dashboard</label><label>Status<select value={draft.status} onChange={event => onDraftChange({ ...draft, status: event.target.value })}><option value="active">Active</option><option value="archived">Archived</option></select></label></div>
        <button type="button" className="ui-button ui-button--primary" onClick={onSaveNote} disabled={disabled}>{draft.id ? 'Save note' : 'Create note'}</button>
      </aside>
    </div>
  );
}

function ChronicleReports({ reports, afterActionIncludeMechanics, onAfterActionMechanicsChange }) {
  return (
    <div className="chronicle-report-grid">
      {reports.map(report => <article key={report.id} className="chronicle-report-card"><header><span>{report.kicker}</span><h3>{report.title}</h3><p>{report.description}</p></header>{report.id === 'journal' && <label className="chronicle-check"><input type="checkbox" checked={afterActionIncludeMechanics} onChange={event => onAfterActionMechanicsChange(event.target.checked)} /> Include mechanical detail</label>}<div className="chronicle-report-card__status"><span>{report.value?.markdown ? `Ready · ${displayTime(report.value.generatedAt)}` : 'Not generated in this app session'}</span></div>{report.value?.markdown && <pre>{report.value.markdown}</pre>}<footer><button type="button" className="ui-button ui-button--primary" onClick={report.onGenerate} disabled={report.loading}>{report.loading ? 'Writing…' : report.value?.markdown ? 'Regenerate' : 'Generate'}</button><button type="button" className="ui-button ui-button--ghost" onClick={report.onDownload} disabled={!report.value?.markdown}>Download Markdown</button></footer></article>)}
    </div>
  );
}

function ChronicleConsequences({ entries, total, filter, entityOptions, categoryOptions, onFilterChange }) {
  return (
    <section className="chronicle-consequences">
      <div className="chronicle-filter-bar">
        <div><span>Cause and consequence</span><strong>{entries.length}/{total}</strong></div>
        <label>Entity<select value={filter.entity} onChange={event => onFilterChange({ ...filter, entity: event.target.value })}><option value="">All entities</option>{entityOptions.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
        <label>Category<select value={filter.category} onChange={event => onFilterChange({ ...filter, category: event.target.value })}><option value="">All categories</option>{categoryOptions.map(value => <option key={value} value={value}>{humanizeWorldKind(value)}</option>)}</select></label>
        <label>Search<input value={filter.query} onChange={event => onFilterChange({ ...filter, query: event.target.value })} placeholder="Event, actor, explanation…" /></label>
        <button type="button" onClick={() => onFilterChange({ entity: '', category: '', query: '' })}>Clear</button>
      </div>
      <div className="chronicle-consequence-list">
        {entries.map(entry => <article key={entry.id}><header><div><span>{humanizeWorldKind(entry.category || entry.type)}</span><h3>{entry.title || entry.type || 'Consequence'}</h3></div><time>{displayTime(entry.createdAt || entry.occurredAt)}</time></header><p>{entry.summary}</p>{entry.explanation && <blockquote><strong>Why</strong>{entry.explanation}</blockquote>}{entry.relatedEntities?.length > 0 && <div>{entry.relatedEntities.map(entity => <button type="button" key={`${entry.id}-${entity}`} onClick={() => onFilterChange({ ...filter, entity })}>{entity}</button>)}</div>}<small>{entry.provenance ? humanizeWorldKind(entry.provenance) : 'Campaign record'}</small></article>)}
        {!entries.length && <EmptyState>No consequences match the current filters.</EmptyState>}
      </div>
    </section>
  );
}

export default function ChronicleWorkspace({
  section,
  onSectionChange,
  sessions = [],
  selectedSession,
  onSelectSession,
  onLoadSession,
  archiveLoading,
  journal,
  highlights = [],
  timeline = [],
  filteredTimeline = [],
  archiveFilter,
  archiveKindOptions = [],
  onArchiveFilterChange,
  onOpenDirector,
  notes = [],
  allNotesCount = 0,
  noteFilter,
  noteCategories = [],
  onNoteFilterChange,
  noteDraft,
  onNoteDraftChange,
  onNewNote,
  onSaveNote,
  onEditNote,
  onPinNote,
  onArchiveNote,
  reports = [],
  afterActionIncludeMechanics,
  onAfterActionMechanicsChange,
  consequences = [],
  allConsequencesCount = 0,
  consequenceFilter,
  consequenceEntityOptions = [],
  consequenceCategoryOptions = [],
  onConsequenceFilterChange,
  disabled,
}) {
  return (
    <section className="chronicle-workspace" aria-label="Campaign chronicle">
      <header className="chronicle-hero"><div><p>Campaign memory</p><h2>{selectedSession?.title || 'The Chronicle'}</h2><span>Historical record, curated notes, generated recaps, and the consequences that shaped the campaign.</span></div><div className="chronicle-hero__stats"><div><strong>{sessions.length}</strong><span>Sessions</span></div><div><strong>{allNotesCount}</strong><span>Notes</span></div><div><strong>{allConsequencesCount}</strong><span>Consequences</span></div></div></header>
      <ChronicleTabs section={section} onChange={onSectionChange} counts={{ timeline: timeline.length, notes: allNotesCount, reports: reports.filter(item => item.value?.markdown).length, consequences: allConsequencesCount }} />
      <div className="chronicle-workspace__body">
        {section === 'timeline' && <ChronicleTimeline sessions={sessions} selectedSession={selectedSession} onSelectSession={onSelectSession} onLoadSession={onLoadSession} archiveLoading={archiveLoading} journal={journal} highlights={highlights} timeline={timeline} filteredTimeline={filteredTimeline} filter={archiveFilter} kindOptions={archiveKindOptions} onFilterChange={onArchiveFilterChange} onOpenDirector={onOpenDirector} />}
        {section === 'notes' && <ChronicleNotes notes={notes} allCount={allNotesCount} filter={noteFilter} categories={noteCategories} onFilterChange={onNoteFilterChange} draft={noteDraft} onDraftChange={onNoteDraftChange} onNewNote={onNewNote} onSaveNote={onSaveNote} onEditNote={onEditNote} onPinNote={onPinNote} onArchiveNote={onArchiveNote} disabled={disabled} />}
        {section === 'reports' && <ChronicleReports reports={reports} afterActionIncludeMechanics={afterActionIncludeMechanics} onAfterActionMechanicsChange={onAfterActionMechanicsChange} />}
        {section === 'consequences' && <ChronicleConsequences entries={consequences} total={allConsequencesCount} filter={consequenceFilter} entityOptions={consequenceEntityOptions} categoryOptions={consequenceCategoryOptions} onFilterChange={onConsequenceFilterChange} />}
      </div>
    </section>
  );
}
