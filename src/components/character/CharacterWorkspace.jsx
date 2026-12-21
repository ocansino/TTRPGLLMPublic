import { useRef } from 'react';
import {
  buildDamageSegments,
  buildRatingSegments,
  characterIdentityLine,
} from '../../utils/characterPresentation';
import useDialogFocus from '../../hooks/useDialogFocus';
import CharacterEffectsPanel from './CharacterEffectsPanel';
import CharacterRecoveryPanel from './CharacterRecoveryPanel';
import CharacterDamagePanel from './CharacterDamagePanel';
import CharacterBeastPanel from './CharacterBeastPanel';

const sections = [
  ['overview', 'Overview'],
  ['traits', 'Attributes & skills'],
  ['powers', 'Disciplines & powers'],
  ['hooks', 'Hooks & notes'],
  ['progression', 'Progression'],
];

const itemName = item => typeof item === 'string' ? item : item?.name;
const itemDescription = item => typeof item === 'string' ? '' : item?.summary || item?.description || item?.details || '';

export function DotTracker({ value = 0, max = 5, label, compact = false }) {
  const segments = buildRatingSegments(value, max);
  return (
    <span className={`character-dots${compact ? ' character-dots--compact' : ''}`} role="img" aria-label={`${label || 'Rating'} ${value} of ${max}`}>
      {segments.map((state, index) => <span key={index} className={`character-dot character-dot--${state}`} aria-hidden="true" />)}
    </span>
  );
}

export function DamageTracker({ label, max, superficial = 0, aggravated = 0, ui = {} }) {
  const segments = buildDamageSegments({ max, superficial, aggravated });
  const superficialSuffix = ui.superficialSuffix || 'S';
  const aggravatedSuffix = ui.aggravatedSuffix || 'A';
  return (
    <div className="character-resource character-resource--damage">
      <div className="character-resource__heading">
        <span>{label}</span>
        <strong>{superficial}{superficialSuffix} / {aggravated}{aggravatedSuffix}</strong>
      </div>
      <div className="character-damage-track" role="img" aria-label={`${label}: ${superficial} superficial and ${aggravated} aggravated damage, maximum ${max}`}>
        {segments.map((state, index) => <span key={index} className={`character-damage character-damage--${state}`} aria-hidden="true" />)}
      </div>
    </div>
  );
}

function TraitCard({ trait, specialties = [], max = 5 }) {
  return (
    <article className="character-trait-card">
      <div>
        <h4>{trait.name}</h4>
        {specialties.length > 0 && (
          <p className="character-specialties">{specialties.map(item => item.name).filter(Boolean).join(' / ')}</p>
        )}
      </div>
      <DotTracker value={trait.value} max={max} label={trait.name} compact />
    </article>
  );
}

function EmptyCharacterSection({ children }) {
  return <p className="character-empty">{children}</p>;
}

function NamedItemList({ items = [], empty = 'None recorded.' }) {
  if (!items.length) return <EmptyCharacterSection>{empty}</EmptyCharacterSection>;
  return (
    <div className="character-item-list">
      {items.map((item, index) => (
        <article key={`${itemName(item)}-${index}`}>
          <h4>{itemName(item) || 'Untitled entry'}</h4>
          {itemDescription(item) && <p>{itemDescription(item)}</p>}
        </article>
      ))}
    </div>
  );
}

function CharacterOverview({ actor, sheet, attributes, skills, traitMax, specialtiesForSkill, recentProgression }) {
  const topAttributes = sheet.topAttributes?.length ? sheet.topAttributes : attributes.slice().sort((a, b) => b.value - a.value).slice(0, 6);
  const topSkills = sheet.topSkills?.length ? sheet.topSkills : skills.slice().sort((a, b) => b.value - a.value).slice(0, 6);
  const identity = sheet.identity || {};
  return (
    <div className="character-section-grid character-section-grid--overview">
      <section className="character-panel">
        <div className="character-panel__heading"><span>01</span><h3>Signature traits</h3></div>
        <div className="character-trait-grid">
          {topAttributes.map(trait => <TraitCard key={`top-attribute-${trait.name}`} trait={trait} max={traitMax} />)}
          {!topAttributes.length && <EmptyCharacterSection>No attributes imported yet.</EmptyCharacterSection>}
        </div>
      </section>
      <section className="character-panel">
        <div className="character-panel__heading"><span>02</span><h3>Practiced skills</h3></div>
        <div className="character-trait-grid">
          {topSkills.map(trait => <TraitCard key={`top-skill-${trait.name}`} trait={trait} max={traitMax} specialties={specialtiesForSkill(sheet.specialties, trait.name)} />)}
          {!topSkills.length && <EmptyCharacterSection>No skills imported yet.</EmptyCharacterSection>}
        </div>
      </section>
      <section className="character-panel character-panel--story">
        <div className="character-panel__heading"><span>03</span><h3>Tonight's compass</h3></div>
        <dl className="character-story-hooks">
          <div><dt>Ambition</dt><dd>{identity.ambition || 'Not recorded.'}</dd></div>
          <div><dt>Desire</dt><dd>{identity.desire || 'Not recorded.'}</dd></div>
          <div><dt>Notes</dt><dd>{sheet.editable?.sessionNotes || sheet.sessionNotes || actor.metadata?.sessionNotes || 'No session note yet.'}</dd></div>
        </dl>
      </section>
      <section className="character-panel">
        <div className="character-panel__heading"><span>04</span><h3>Recent progression</h3></div>
        {recentProgression.length ? (
          <div className="character-progression-list">
            {recentProgression.map(record => (
              <article key={record.id}>
                <span className={`character-xp character-xp--${record.kind}`}>{record.kind} {record.amount} XP</span>
                <p>{record.reason}</p>
              </article>
            ))}
          </div>
        ) : <EmptyCharacterSection>No progression recorded yet.</EmptyCharacterSection>}
      </section>
    </div>
  );
}

function CharacterTraits({ sheet, attributes, skills, traitMax, specialtiesForSkill }) {
  return (
    <div className="character-section-grid">
      <section className="character-panel">
        <div className="character-panel__heading"><span>A</span><h3>Attributes</h3></div>
        <div className="character-trait-grid">
          {attributes.map(trait => <TraitCard key={`attribute-${trait.name}`} trait={trait} max={traitMax} />)}
          {!attributes.length && <EmptyCharacterSection>No attributes imported yet.</EmptyCharacterSection>}
        </div>
      </section>
      <section className="character-panel">
        <div className="character-panel__heading"><span>S</span><h3>Skills & specialties</h3></div>
        <div className="character-trait-grid">
          {skills.map(trait => <TraitCard key={`skill-${trait.name}`} trait={trait} max={traitMax} specialties={specialtiesForSkill(sheet.specialties, trait.name)} />)}
          {!skills.length && <EmptyCharacterSection>No skills imported yet.</EmptyCharacterSection>}
        </div>
      </section>
    </div>
  );
}

function CharacterPowers({ sheet, powers, traitMax, onOpenPower }) {
  return (
    <div className="character-section-grid">
      <section className="character-panel">
        <div className="character-panel__heading"><span>D</span><h3>Disciplines</h3></div>
        <div className="character-trait-grid">
          {(sheet.disciplines || []).map(trait => <TraitCard key={`discipline-${trait.name}`} trait={trait} max={traitMax} />)}
          {!sheet.disciplines?.length && <EmptyCharacterSection>No disciplines imported.</EmptyCharacterSection>}
        </div>
      </section>
      <section className="character-panel">
        <div className="character-panel__heading"><span>P</span><h3>Powers & rituals</h3></div>
        <div className="character-power-grid">
          {powers.map(power => (
            <button key={`${power.detailType}-${power.name}`} type="button" onClick={() => onOpenPower(power)}>
              <span>{power.detailType}</span>
              <strong>{power.name}</strong>
              <small>{[power.discipline, power.level ? `Level ${power.level}` : '', power.dicePool].filter(Boolean).join(' / ') || power.summary || 'View details'}</small>
            </button>
          ))}
          {!powers.length && <EmptyCharacterSection>No powers or rituals imported.</EmptyCharacterSection>}
        </div>
      </section>
    </div>
  );
}

function CharacterHooks({ actor, sheet }) {
  const identity = sheet.identity || {};
  const editable = sheet.editable || {};
  return (
    <div className="character-section-grid">
      <section className="character-panel">
        <div className="character-panel__heading"><span>+</span><h3>Merits</h3></div>
        <NamedItemList items={sheet.merits} />
      </section>
      <section className="character-panel">
        <div className="character-panel__heading"><span>−</span><h3>Flaws</h3></div>
        <NamedItemList items={sheet.flaws} />
      </section>
      <section className="character-panel">
        <div className="character-panel__heading"><span>T</span><h3>Touchstones</h3></div>
        <NamedItemList items={sheet.touchstones} />
      </section>
      <section className="character-panel character-panel--story">
        <div className="character-panel__heading"><span>N</span><h3>Character notes</h3></div>
        <dl className="character-story-hooks">
          <div><dt>Ambition</dt><dd>{identity.ambition || editable.ambition || 'Not recorded.'}</dd></div>
          <div><dt>Desire</dt><dd>{identity.desire || editable.desire || 'Not recorded.'}</dd></div>
          <div><dt>Persistent notes</dt><dd>{editable.notes || sheet.notes || actor.metadata?.notes || 'No notes recorded.'}</dd></div>
          <div><dt>Session notes</dt><dd>{editable.sessionNotes || sheet.sessionNotes || actor.metadata?.sessionNotes || 'No session notes recorded.'}</dd></div>
        </dl>
      </section>
    </div>
  );
}

export function CharacterWorkspace({
  actors = [],
  selectedActor,
  section = 'overview',
  onSelectActor,
  onSectionChange,
  onEdit,
  onImport,
  onOpenPower,
  disabled = false,
  resourceUi = {},
  damageConfig = {},
  beastConfig = null,
  traitMax = 5,
  progressionRecords = [],
  specialtiesForSkill = () => [],
  effects = [],
  beastTriggers = [],
  effectDefinitions = [],
  onCreateEffect = () => {},
  onResolveEffect = () => {},
  onRecoverWillpower = () => {},
  onMendSuperficialHealth = () => {},
  onMendAggravatedHealth = () => {},
  onApplyDamage = () => {},
  onCreateBeastTrigger = () => {},
  onResolveBeastTrigger = () => {},
  pendingMechanic = false,
}) {
  const sheet = selectedActor?.sheetSummary || {};
  const attributes = sheet.attributes || (selectedActor?.traits || []).filter(trait => trait.category === 'attribute');
  const skills = sheet.skills || (selectedActor?.traits || []).filter(trait => trait.category === 'skill');
  const powers = [
    ...(sheet.powers || []).map(power => ({ ...power, detailType: 'Power' })),
    ...(sheet.rituals || []).map(power => ({ ...power, detailType: 'Ritual' })),
  ];
  const resources = selectedActor?.resources || {};
  const identity = sheet.identity || {};
  const hungerUi = resourceUi.hunger || { label: 'Primary resource', min: 0, max: 5 };
  const healthUi = resourceUi.health || { label: 'Health damage' };
  const willpowerUi = resourceUi.willpower || { label: 'Willpower damage' };
  const humanityUi = resourceUi.humanity || { label: 'Humanity', max: 10 };
  const experienceUi = resourceUi.experience || { label: 'Experience' };
  const recentProgression = progressionRecords.filter(record => record.entityId === selectedActor?.id).slice(0, 4);

  return (
    <section id="character-sheet" className="character-workspace" aria-label="Character records">
      <aside className="character-roster" aria-label="Character roster">
        <div className="character-roster__heading">
          <p>Roster</p><span>{actors.length}</span>
        </div>
        <div className="character-roster__list">
          {actors.map(actor => (
            <button key={actor.id} type="button" aria-current={actor.id === selectedActor?.id ? 'true' : undefined} onClick={() => onSelectActor(actor.id)}>
              <span className="character-roster__monogram" aria-hidden="true">{actor.name?.slice(0, 1) || '?'}</span>
              <span><strong>{actor.name}</strong><small>{characterIdentityLine(actor)}</small></span>
            </button>
          ))}
          {!actors.length && <EmptyCharacterSection>No imported character sheets yet.</EmptyCharacterSection>}
        </div>
      </aside>

      <div className="character-dossier">
        {selectedActor ? <>
          <header className="character-identity">
            <div>
              <p className="character-identity__eyebrow">Character record</p>
              <h2>{selectedActor.name}</h2>
              <p className="character-identity__line">{characterIdentityLine(selectedActor, sheet)}</p>
            </div>
            <div className="character-identity__actions">
              <button type="button" className="ui-button ui-button--ghost" onClick={onImport} disabled={disabled}>Import JSON</button>
              <button type="button" className="ui-button ui-button--primary" onClick={onEdit} disabled={disabled}>GM override</button>
            </div>
          </header>

          <div className="character-resource-deck">
            <div className="character-resource character-resource--primary">
              <div className="character-resource__heading"><span>{hungerUi.label}</span><strong>{resources.hunger ?? 0} / {hungerUi.max ?? 5}</strong></div>
              <DotTracker value={resources.hunger ?? 0} max={hungerUi.max ?? 5} label={hungerUi.label} />
            </div>
            <DamageTracker label={healthUi.label} max={sheet.limits?.maxHealth || 20} superficial={resources.superficialHealth} aggravated={resources.aggravatedHealth} ui={healthUi} />
            <DamageTracker label={willpowerUi.label} max={sheet.limits?.maxWillpower || 20} superficial={resources.superficialWillpower} aggravated={resources.aggravatedWillpower} ui={willpowerUi} />
            <div className="character-resource character-resource--paired">
              <div><span>{humanityUi.label}</span><strong>{identity.humanity ?? sheet.editable?.humanity ?? '—'}</strong></div>
              <div><span>{experienceUi.shortLabel || experienceUi.label}</span><strong>{identity.experience ?? sheet.editable?.experience ?? 0}</strong></div>
            </div>
          </div>

          <nav className="character-tabs" aria-label="Character sections">
            {sections.map(([value, label]) => <button key={value} type="button" aria-current={section === value ? 'page' : undefined} onClick={() => onSectionChange(value)}>{label}</button>)}
          </nav>

          <div className="character-section" aria-live="polite">
            {section === 'overview' && <CharacterOverview actor={selectedActor} sheet={sheet} attributes={attributes} skills={skills} traitMax={traitMax} specialtiesForSkill={specialtiesForSkill} recentProgression={recentProgression} />}
            {section === 'traits' && <CharacterTraits sheet={sheet} attributes={attributes} skills={skills} traitMax={traitMax} specialtiesForSkill={specialtiesForSkill} />}
            {section === 'powers' && <CharacterPowers sheet={sheet} powers={powers} traitMax={traitMax} onOpenPower={onOpenPower} />}
            {section === 'hooks' && <CharacterHooks actor={selectedActor} sheet={sheet} />}
            {section === 'progression' && <p className="character-progression-intro">The full XP ledger and progression controls continue below for {selectedActor.name}.</p>}
          </div>

          <div className="character-procedures-heading">
            <div><p>Session mechanics</p><h3>Rules procedures</h3></div>
            <span>Damage · Beast · Effects · Recovery</span>
          </div>

          <CharacterDamagePanel
            actor={selectedActor}
            configuration={damageConfig}
            disabled={disabled}
            pending={pendingMechanic}
            onApply={onApplyDamage}
          />

          <CharacterBeastPanel
            actor={selectedActor}
            configuration={beastConfig}
            triggers={beastTriggers}
            disabled={disabled}
            pending={pendingMechanic}
            onCreate={onCreateBeastTrigger}
            onResolve={onResolveBeastTrigger}
          />

          <CharacterEffectsPanel
            actor={selectedActor}
            effects={effects}
            definitions={effectDefinitions}
            disabled={disabled}
            onCreate={onCreateEffect}
            onResolve={onResolveEffect}
          />

          <CharacterRecoveryPanel
            actor={selectedActor}
            disabled={disabled}
            pending={pendingMechanic}
            onRecoverWillpower={onRecoverWillpower}
            onMendSuperficialHealth={onMendSuperficialHealth}
            onMendAggravatedHealth={onMendAggravatedHealth}
          />
        </> : <EmptyCharacterSection>Select or import a character to begin.</EmptyCharacterSection>}
      </div>
    </section>
  );
}

export function CharacterQuickView({ open, actor, resourceUi = {}, traitMax = 5, onClose, onOpenFull }) {
  const dialogRef = useRef(null);
  useDialogFocus(open && Boolean(actor), onClose, dialogRef);
  if (!open || !actor) return null;
  const sheet = actor.sheetSummary || {};
  const attributes = sheet.topAttributes?.length ? sheet.topAttributes : (actor.traits || []).filter(trait => trait.category === 'attribute').slice(0, 3);
  const skills = sheet.topSkills?.length ? sheet.topSkills : (actor.traits || []).filter(trait => trait.category === 'skill').slice(0, 3);
  const hungerUi = resourceUi.hunger || { label: 'Resource', max: 5 };
  const healthUi = resourceUi.health || { label: 'Health' };
  const willpowerUi = resourceUi.willpower || { label: 'Willpower' };
  return (
    <div className="character-quick-view__scrim" role="presentation" onMouseDown={event => event.target === event.currentTarget && onClose()}>
      <aside ref={dialogRef} tabIndex="-1" className="character-quick-view" role="dialog" aria-modal="true" aria-label={`${actor.name} quick reference`}>
        <header><div><p>Quick reference</p><h2>{actor.name}</h2><span>{characterIdentityLine(actor, sheet)}</span></div><button type="button" aria-label="Close character quick reference" onClick={onClose}>×</button></header>
        <div className="character-quick-view__resources">
          <div><span>{hungerUi.shortLabel || hungerUi.label}</span><strong>{actor.resources?.hunger ?? 0}/{hungerUi.max ?? 5}</strong></div>
          <div><span>{healthUi.shortLabel || healthUi.label}</span><strong>{actor.resources?.superficialHealth ?? 0}{healthUi.superficialSuffix || 'S'} / {actor.resources?.aggravatedHealth ?? 0}{healthUi.aggravatedSuffix || 'A'}</strong></div>
          <div><span>{willpowerUi.shortLabel || willpowerUi.label}</span><strong>{actor.resources?.superficialWillpower ?? 0}{willpowerUi.superficialSuffix || 'S'} / {actor.resources?.aggravatedWillpower ?? 0}{willpowerUi.aggravatedSuffix || 'A'}</strong></div>
        </div>
        {actor.activeEffects?.filter(effect => effect.visibility === 'player').length > 0 && (
          <section>
            <h3>Active conditions</h3>
            <div className="character-effect-modifiers">
              {actor.activeEffects.filter(effect => effect.visibility === 'player').map(effect => (
                <span key={effect.id}>{effect.name} · {effect.durationLabel}</span>
              ))}
            </div>
          </section>
        )}
        <section><h3>Best pools at a glance</h3><div className="character-quick-view__traits">{[...attributes, ...skills].slice(0, 6).map(trait => <div key={trait.name}><span>{trait.name}</span><DotTracker value={trait.value} max={traitMax} label={trait.name} compact /></div>)}</div></section>
        <section><h3>Tonight</h3><p><strong>Ambition</strong>{sheet.identity?.ambition || 'Not recorded.'}</p><p><strong>Desire</strong>{sheet.identity?.desire || 'Not recorded.'}</p></section>
        <footer><button type="button" className="ui-button ui-button--ghost" onClick={onClose}>Return to play</button><button type="button" className="ui-button ui-button--primary" onClick={onOpenFull}>Open Characters</button></footer>
      </aside>
    </div>
  );
}

export function PowerDetailDialog({ power, rouseLabel = 'Rouse check', rouseShortLabel = 'Rouse', loading, pending, onClose, onActivate }) {
  const dialogRef = useRef(null);
  useDialogFocus(Boolean(power), onClose, dialogRef);
  if (!power) return null;
  return (
    <div className="character-power-dialog__scrim" role="presentation">
      <section ref={dialogRef} tabIndex="-1" className="character-power-dialog" role="dialog" aria-modal="true" aria-label={`${power.name} details`}>
        <header><div><p>{power.detailType || 'Power'} details</p><h2>{power.name}</h2><span>{[power.discipline, power.level ? `Level ${power.level}` : '', power.requiredTime ? `Time ${power.requiredTime}` : ''].filter(Boolean).join(' / ')}</span></div><button type="button" aria-label="Close power details" onClick={onClose}>×</button></header>
        <div className="character-power-dialog__body">
          <section><h3>Summary</h3><p>{power.summary || power.description || 'No summary provided in the imported sheet.'}</p></section>
          <div><section><h3>Dice pool</h3><p>{power.dicePool || 'Resolve from the fiction or power text.'}</p></section><section><h3>Cost</h3><p>{Number.isInteger(power.rouseChecks) ? `${power.rouseChecks} ${rouseLabel}${power.rouseChecks === 1 ? '' : 's'}` : `No listed ${rouseShortLabel} cost.`}</p></section></div>
          {(power.ingredients || power.amalgamPrerequisites?.length > 0) && <section><h3>Requirements</h3>{power.ingredients && <p>{power.ingredients}</p>}{power.amalgamPrerequisites?.length > 0 && <p>Amalgam: {power.amalgamPrerequisites.join(', ')}</p>}</section>}
        </div>
        <footer><button type="button" className="ui-button ui-button--ghost" onClick={onClose}>Close</button><button type="button" className="ui-button ui-button--primary" onClick={() => onActivate(power)} disabled={loading || pending}>Activate</button></footer>
      </section>
    </div>
  );
}
