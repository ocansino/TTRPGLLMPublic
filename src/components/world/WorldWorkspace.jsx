import { useMemo, useState } from 'react';
import { humanizeWorldKind, relationshipTension, trackerPercent } from '../../utils/worldPresentation';

const views = [
  ['overview', 'Now'],
  ['relationships', 'Relationships'],
  ['places', 'Places'],
  ['lore', 'Factions & facts'],
];

const asText = value => typeof value === 'string' ? value : value?.content || value?.summary || value?.name || '';

function EmptyState({ children }) {
  return <p className="world-empty">{children}</p>;
}

function WorldTabs({ view, onChange }) {
  return (
    <nav className="world-tabs" aria-label="World views">
      {views.map(([id, label]) => <button type="button" key={id} aria-current={view === id ? 'page' : undefined} onClick={() => onChange(id)}>{label}</button>)}
    </nav>
  );
}

function PressureCard({ item, kind }) {
  const max = item.max ?? 6;
  const value = item.pressure ?? item.value ?? 0;
  return (
    <article className={`world-pressure world-pressure--${kind}`}>
      <div><span>{kind}</span><strong>{value}/{max}</strong></div>
      <h4>{item.name}</h4>
      <div className="world-pressure__track" role="img" aria-label={`${item.name} ${value} of ${max}`}><span style={{ width: `${trackerPercent(value, max)}%` }} /></div>
      {(item.currentStep || item.goal || item.summary) && <p>{item.currentStep || item.goal || item.summary}</p>}
    </article>
  );
}

function WorldOverview({ scene, agendas, clocks, consequences }) {
  const participants = scene?.participants || [];
  return (
    <div className="world-overview-grid">
      <section className="world-scene-card">
        <div className="world-section-heading"><span>Current stage</span><strong>{participants.length} present</strong></div>
        <h3>{scene?.location || 'No active scene'}</h3>
        <p className="world-scene-card__summary">{scene?.summary || 'The campaign is waiting for the next move.'}</p>
        <div className="world-scene-columns">
          <div><h4>Participants</h4>{participants.length ? participants.map((item, index) => <p key={`${item.name || item}-${index}`}><strong>{item.name || item}</strong>{item.zone ? ` · ${item.zone}` : ''}{item.activity ? ` — ${item.activity}` : ''}</p>) : <EmptyState>No one is currently recorded here.</EmptyState>}</div>
          <div><h4>Visible threats</h4>{scene?.visibleThreats?.length ? scene.visibleThreats.map((item, index) => <p key={`${item}-${index}`}>{asText(item)}</p>) : <EmptyState>No visible threat is recorded.</EmptyState>}</div>
          <div><h4>Open questions</h4>{scene?.openQuestions?.length ? scene.openQuestions.map((item, index) => <p key={`${item}-${index}`}>{asText(item)}</p>) : <EmptyState>The next move remains open.</EmptyState>}</div>
        </div>
      </section>

      <section className="world-panel">
        <div className="world-section-heading"><span>Active pressure</span><strong>{agendas.length + clocks.length}</strong></div>
        <div className="world-pressure-list">
          {agendas.slice(0, 4).map(item => <PressureCard key={item.id || item.name} item={item} kind="agenda" />)}
          {clocks.slice(0, 4).map(item => <PressureCard key={item.id || item.name} item={item} kind="clock" />)}
          {!agendas.length && !clocks.length && <EmptyState>No pressure or clocks are active.</EmptyState>}
        </div>
      </section>

      <section className="world-panel world-panel--wide">
        <div className="world-section-heading"><span>Recent consequences</span><strong>{consequences.length}</strong></div>
        <div className="world-consequence-strip">
          {consequences.slice(0, 6).map(entry => <article key={entry.id}><span>{humanizeWorldKind(entry.category || entry.type)}</span><h4>{entry.title || entry.type || 'Consequence'}</h4><p>{entry.summary || entry.explanation}</p></article>)}
          {!consequences.length && <EmptyState>No consequences have been recorded.</EmptyState>}
        </div>
      </section>
    </div>
  );
}

function RelationshipDetail({ memory, edges }) {
  if (!memory) return <EmptyState>Select a relationship to inspect it.</EmptyState>;
  const tension = relationshipTension(memory);
  const relatedEdges = edges.filter(edge => (edge.from === memory.source && edge.to === memory.target) || (edge.from === memory.target && edge.to === memory.source));
  return (
    <article className="world-detail-card">
      <header><div><span>Relationship memory</span><h3>{memory.source} <i>→</i> {memory.target}</h3></div><em>{memory.visibility || 'gm'}</em></header>
      <blockquote>{memory.currentFeeling || 'No current feeling recorded.'}</blockquote>
      {memory.reason && <p className="world-detail-card__reason">{memory.reason}</p>}
      <div className="world-score-grid">
        {['trust', 'concern', 'resentment'].map(key => <div key={key}><span>{key}</span><strong>{memory.scores?.[key] ?? 0}</strong></div>)}
      </div>
      <p className="world-tension-summary">Emotional weight {tension.total} · {tension.entanglements} concrete entanglement{tension.entanglements === 1 ? '' : 's'}</p>
      <div className="world-entanglement-grid">
        {[['Debts', memory.debts], ['Promises', memory.promises], ['Leverage', memory.leverage], ['Boundaries', memory.boundaries]].map(([label, items]) => (
          <section key={label}><h4>{label}</h4>{items?.length ? items.map((item, index) => <p key={`${label}-${index}`}>{asText(item)}</p>) : <small>None recorded.</small>}</section>
        ))}
      </div>
      {relatedEdges.length > 0 && <section className="world-related-edges"><h4>World-model edges</h4>{relatedEdges.map((edge, index) => <p key={`${edge.from}-${edge.to}-${index}`}>{edge.from} — {edge.kind} → {edge.to}</p>)}</section>}
    </article>
  );
}

function WorldRelationships({ memories, edges, onOpenDirector }) {
  const [selectedId, setSelectedId] = useState(memories[0]?.id || '');
  const selected = memories.find(item => item.id === selectedId) || memories[0];
  return (
    <div className="world-master-detail">
      <aside className="world-master-list">
        <div className="world-section-heading"><span>Relationship map</span><button type="button" onClick={onOpenDirector}>Edit in Director</button></div>
        {memories.map(memory => {
          const tension = relationshipTension(memory);
          return <button type="button" key={memory.id} aria-current={memory.id === selected?.id ? 'true' : undefined} onClick={() => setSelectedId(memory.id)}><strong>{memory.source} → {memory.target}</strong><span>{memory.currentFeeling || 'No feeling recorded'}</span><small>Weight {tension.total} · {memory.visibility || 'gm'}</small></button>;
        })}
        {!memories.length && <EmptyState>No relationship memories recorded.</EmptyState>}
      </aside>
      <RelationshipDetail memory={selected} edges={edges} />
    </div>
  );
}

function WorldPlaces({ locations, scene }) {
  const [selectedId, setSelectedId] = useState(locations[0]?.id || '');
  const selected = locations.find(item => item.id === selectedId) || locations[0];
  return (
    <div className="world-master-detail">
      <aside className="world-master-list">
        <div className="world-section-heading"><span>Known places</span><strong>{locations.length}</strong></div>
        {locations.map(location => <button type="button" key={location.id} aria-current={location.id === selected?.id ? 'true' : undefined} onClick={() => setSelectedId(location.id)}><strong>{location.name}</strong><span>{humanizeWorldKind(location.kind)}</span><small>{location.participants?.length || 0} present · {(location.notes?.length || 0) + (location.planning?.length || 0)} links</small></button>)}
        {!locations.length && <EmptyState>No locations detected yet.</EmptyState>}
      </aside>
      {selected ? <article className="world-detail-card world-place-detail">
        <header><div><span>{humanizeWorldKind(selected.kind)}</span><h3>{selected.name}</h3></div>{selected.id === 'current-scene-location' && <em>Current scene</em>}</header>
        <p className="world-place-detail__summary">{selected.summary || 'No description has been recorded.'}</p>
        {selected.id === 'current-scene-location' && scene?.zones?.length > 0 && <section><h4>Zones</h4><div className="world-zone-grid">{scene.zones.map((zone, index) => <article key={`${zone.name}-${index}`}><strong>{zone.name}</strong><p>{zone.description || zone.pressure || 'No detail recorded.'}</p></article>)}</div></section>}
        <div className="world-entanglement-grid">
          <section><h4>Present</h4>{selected.participants?.length ? selected.participants.map((item, index) => <p key={`${item}-${index}`}>{item}</p>) : <small>No participants linked.</small>}</section>
          <section><h4>Campaign notes</h4>{selected.notes?.length ? selected.notes.map(item => <p key={item.id}>{item.title}</p>) : <small>No notes linked.</small>}</section>
          <section><h4>Prepared material</h4>{selected.planning?.length ? selected.planning.map(item => <p key={item.id}>{item.title}</p>) : <small>No prep linked.</small>}</section>
          <section><h4>Routes</h4>{selected.id === 'current-scene-location' && scene?.routes?.length ? scene.routes.map((route, index) => <p key={`${route.from}-${route.to}-${index}`}>{route.from || '?'} → {route.to || '?'}{route.status ? ` · ${route.status}` : ''}</p>) : <small>No routes linked.</small>}</section>
        </div>
      </article> : <EmptyState>Select a place to inspect it.</EmptyState>}
    </div>
  );
}

function WorldLore({ entities, facts, knowledge, consequences, agendas }) {
  const [selectedId, setSelectedId] = useState(entities[0]?.id || '');
  const selected = entities.find(entity => entity.id === selectedId) || entities[0];
  const detail = useMemo(() => {
    if (!selected) return null;
    const name = selected.name;
    const mentions = value => JSON.stringify(value || '').toLowerCase().includes(name.toLowerCase());
    return {
      facts: facts.filter(item => item.subject === name || mentions(item.content) || mentions(item.predicate)),
      knowledge: knowledge.filter(item => item.entity === name || item.subject === name || mentions(item.content)),
      consequences: consequences.filter(item => item.relatedEntities?.includes(name)),
      agendas: agendas.filter(item => mentions([item.name, item.goal, item.currentStep, item.currentConsequence])),
    };
  }, [selected, facts, knowledge, consequences, agendas]);
  return (
    <div className="world-master-detail">
      <aside className="world-master-list">
        <div className="world-section-heading"><span>People, factions & places</span><strong>{entities.length}</strong></div>
        {entities.map(entity => <button type="button" key={entity.id} aria-current={entity.id === selected?.id ? 'true' : undefined} onClick={() => setSelectedId(entity.id)}><strong>{entity.name}</strong><span>{humanizeWorldKind(entity.type)}</span><small>{entity.metadata?.summary || entity.metadata?.description || 'Known campaign entity'}</small></button>)}
        {!entities.length && <EmptyState>No world entities recorded.</EmptyState>}
      </aside>
      {selected && detail ? <article className="world-detail-card world-lore-detail">
        <header><div><span>{humanizeWorldKind(selected.type)}</span><h3>{selected.name}</h3></div><em>{detail.facts.length + detail.knowledge.length} records</em></header>
        {(selected.metadata?.summary || selected.metadata?.description) && <p className="world-place-detail__summary">{selected.metadata.summary || selected.metadata.description}</p>}
        <div className="world-entanglement-grid">
          <section><h4>Established facts</h4>{detail.facts.length ? detail.facts.map(item => <p key={item.id}>{item.content || `${item.predicate}: ${item.object || ''}`}</p>) : <small>No facts recorded.</small>}</section>
          <section><h4>Known information</h4>{detail.knowledge.length ? detail.knowledge.map(item => <p key={item.id}>{item.content || `${item.predicate}: ${item.object || ''}`}</p>) : <small>No knowledge records.</small>}</section>
          <section><h4>Active pressure</h4>{detail.agendas.length ? detail.agendas.map(item => <p key={item.id || item.name}>{item.name}: {item.currentStep || item.goal}</p>) : <small>No agenda points here.</small>}</section>
          <section><h4>Consequences</h4>{detail.consequences.length ? detail.consequences.map(item => <p key={item.id}>{item.title || item.summary}</p>) : <small>No consequences linked.</small>}</section>
        </div>
      </article> : <EmptyState>Select an entity to inspect it.</EmptyState>}
    </div>
  );
}

export default function WorldWorkspace({ scene, relationshipMemories = [], relationships = [], locations = [], entities = [], facts = [], knowledge = [], agendas = [], clocks = [], consequences = [], onOpenDirector }) {
  const [view, setView] = useState('overview');
  const activeAgendas = agendas.filter(item => item.status === 'active');
  return (
    <section className="world-workspace" aria-label="Living campaign world">
      <header className="world-hero">
        <div><p>Living campaign</p><h2>{scene?.location || 'The World'}</h2><span>{scene?.summary || 'People, places, pressure, and established truth.'}</span></div>
        <div className="world-hero__stats"><div><strong>{relationshipMemories.length}</strong><span>Relationships</span></div><div><strong>{locations.length}</strong><span>Places</span></div><div><strong>{entities.length}</strong><span>Entities</span></div><div><strong>{activeAgendas.length + clocks.length}</strong><span>Pressures</span></div></div>
      </header>
      <WorldTabs view={view} onChange={setView} />
      <div className="world-workspace__body">
        {view === 'overview' && <WorldOverview scene={scene} agendas={activeAgendas} clocks={clocks} consequences={consequences} />}
        {view === 'relationships' && <WorldRelationships memories={relationshipMemories} edges={relationships} onOpenDirector={onOpenDirector} />}
        {view === 'places' && <WorldPlaces locations={locations} scene={scene} />}
        {view === 'lore' && <WorldLore entities={entities} facts={facts} knowledge={knowledge} consequences={consequences} agendas={agendas} />}
      </div>
    </section>
  );
}
