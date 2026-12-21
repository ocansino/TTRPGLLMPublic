import { useEffect, useMemo, useState } from 'react';

const blankDraft = {
  definitionKey: 'custom',
  kind: 'condition',
  name: '',
  description: '',
  source: '',
  visibility: 'player',
  durationKind: 'manual',
  remainingUses: '1',
  expiresAt: '',
  endCondition: '',
  modifierScope: 'all',
  modifierValue: '0',
  modifierReason: '',
};

const signed = value => `${value > 0 ? '+' : ''}${value}`;

function EffectCard({ effect, disabled, onResolve }) {
  const [resolution, setResolution] = useState('');
  const canResolve = effect.status === 'active' && effect.durationKind !== 'derived';
  return (
    <article className={`character-effect-card character-effect-card--${effect.status}`}>
      <header>
        <div>
          <span>{effect.kind === 'temporary_effect' ? 'Temporary effect' : 'Condition'}</span>
          <h4>{effect.name}</h4>
        </div>
        <span className={`character-effect-status character-effect-status--${effect.status}`}>{effect.status}</span>
      </header>
      {effect.description && <p>{effect.description}</p>}
      <dl>
        <div><dt>Source</dt><dd>{effect.source}</dd></div>
        <div><dt>Duration</dt><dd>{effect.durationLabel}</dd></div>
        <div><dt>Visibility</dt><dd>{effect.visibility}</dd></div>
      </dl>
      {effect.modifiers?.length > 0 && (
        <div className="character-effect-modifiers" aria-label="Mechanical modifiers">
          {effect.modifiers.map((modifier, index) => (
            <span key={`${modifier.scope}-${modifier.value}-${index}`}>
              {modifier.scope} pools {signed(modifier.value)}
              {modifier.reason ? ` · ${modifier.reason}` : ''}
            </span>
          ))}
        </div>
      )}
      {canResolve && (
        <form
          className="character-effect-resolve"
          onSubmit={event => {
            event.preventDefault();
            if (!resolution.trim()) return;
            onResolve(effect.id, resolution.trim());
            setResolution('');
          }}
        >
          <input
            value={resolution}
            onChange={event => setResolution(event.target.value)}
            placeholder="How was this resolved?"
            aria-label={`Resolution for ${effect.name}`}
          />
          <button type="submit" disabled={disabled || resolution.trim().length < 3}>Resolve</button>
        </form>
      )}
      {effect.durationKind === 'derived' && effect.status === 'active' && (
        <p className="character-effect-derived">Rules-managed: clear the underlying trigger to resolve it.</p>
      )}
      {effect.status !== 'active' && effect.metadata?.resolution && (
        <p className="character-effect-resolution">Resolution: {effect.metadata.resolution}</p>
      )}
    </article>
  );
}

export default function CharacterEffectsPanel({
  actor,
  effects = [],
  definitions = [],
  disabled = false,
  onCreate,
  onResolve,
}) {
  const [draft, setDraft] = useState(blankDraft);
  const [showHistory, setShowHistory] = useState(false);
  const selectableDefinitions = useMemo(
    () => definitions.filter(definition => !definition.systemManaged),
    [definitions],
  );
  const active = effects.filter(effect => effect.status === 'active');
  const history = effects.filter(effect => effect.status !== 'active');

  useEffect(() => {
    setDraft(blankDraft);
    setShowHistory(false);
  }, [actor?.id]);

  const chooseDefinition = key => {
    const definition = selectableDefinitions.find(item => item.key === key);
    setDraft(current => ({
      ...current,
      definitionKey: key,
      kind: definition?.kind || current.kind,
      name: definition?.name || '',
      description: definition?.description || '',
      durationKind: definition?.defaultDurationKind || 'manual',
      remainingUses: String(definition?.defaultUses || 1),
      modifierValue: '0',
      modifierReason: '',
    }));
  };

  const submit = event => {
    event.preventDefault();
    if (!actor?.id) return;
    const modifierValue = Number(draft.modifierValue);
    onCreate({
      actorId: actor.id,
      definitionKey: draft.definitionKey,
      kind: draft.kind,
      name: draft.name,
      description: draft.description,
      source: draft.source,
      visibility: draft.visibility,
      durationKind: draft.durationKind,
      remainingUses: draft.durationKind === 'uses' ? Number(draft.remainingUses) : undefined,
      expiresAt: draft.durationKind === 'campaign_time' ? draft.expiresAt : undefined,
      endCondition: draft.endCondition,
      modifiers: Number.isInteger(modifierValue) && modifierValue !== 0
        ? [{
          scope: draft.modifierScope,
          value: modifierValue,
          reason: draft.modifierReason,
        }]
        : [],
    });
    setDraft(blankDraft);
  };

  return (
    <section className="character-effects-panel" aria-label={`${actor?.name || 'Character'} conditions and effects`}>
      <div className="character-effects-panel__heading">
        <div>
          <p>Ongoing state</p>
          <h3>Conditions & temporary effects</h3>
        </div>
        <span>{active.length} active</span>
      </div>

      <div className="character-effect-list">
        {active.map(effect => (
          <EffectCard key={effect.id} effect={effect} disabled={disabled} onResolve={onResolve} />
        ))}
        {!active.length && <p className="character-empty">No active conditions or temporary effects.</p>}
      </div>

      <details className="character-effect-create">
        <summary>Add condition or effect</summary>
        <form onSubmit={submit}>
          <label>
            Template
            <select value={draft.definitionKey} onChange={event => chooseDefinition(event.target.value)}>
              <option value="custom">Custom</option>
              {selectableDefinitions.map(definition => <option key={definition.key} value={definition.key}>{definition.name}</option>)}
            </select>
          </label>
          <label>
            Type
            <select value={draft.kind} onChange={event => setDraft(current => ({ ...current, kind: event.target.value }))}>
              <option value="condition">Condition</option>
              <option value="temporary_effect">Temporary effect</option>
            </select>
          </label>
          <label>
            Name
            <input value={draft.name} onChange={event => setDraft(current => ({ ...current, name: event.target.value }))} required />
          </label>
          <label className="character-effect-create__wide">
            Source
            <input value={draft.source} onChange={event => setDraft(current => ({ ...current, source: event.target.value }))} placeholder="Failed roll, power, injury, table ruling…" required />
          </label>
          <label className="character-effect-create__wide">
            Description
            <textarea rows={2} value={draft.description} onChange={event => setDraft(current => ({ ...current, description: event.target.value }))} />
          </label>
          <label>
            Visibility
            <select value={draft.visibility} onChange={event => setDraft(current => ({ ...current, visibility: event.target.value }))}>
              <option value="player">Player</option>
              <option value="gm">GM only</option>
            </select>
          </label>
          <label>
            Duration
            <select value={draft.durationKind} onChange={event => setDraft(current => ({ ...current, durationKind: event.target.value }))}>
              <option value="manual">Until resolved</option>
              <option value="uses">Relevant rolls</option>
              <option value="campaign_time">Campaign time</option>
            </select>
          </label>
          {draft.durationKind === 'uses' && (
            <label>
              Relevant rolls
              <input type="number" min="1" max="99" value={draft.remainingUses} onChange={event => setDraft(current => ({ ...current, remainingUses: event.target.value }))} />
            </label>
          )}
          {draft.durationKind === 'campaign_time' && (
            <label>
              Expires at
              <input value={draft.expiresAt} onChange={event => setDraft(current => ({ ...current, expiresAt: event.target.value }))} placeholder="2026-01-02T02:00:00-08:00" />
            </label>
          )}
          <label className="character-effect-create__wide">
            End condition
            <input value={draft.endCondition} onChange={event => setDraft(current => ({ ...current, endCondition: event.target.value }))} placeholder="Escapes the restraint, receives aid, leaves the area…" />
          </label>
          <fieldset className="character-effect-create__wide">
            <legend>Optional dice modifier</legend>
            <label>
              Scope
              <select value={draft.modifierScope} onChange={event => setDraft(current => ({ ...current, modifierScope: event.target.value }))}>
                <option value="all">All pools</option>
                <option value="physical">Physical</option>
                <option value="social">Social</option>
                <option value="mental">Mental</option>
              </select>
            </label>
            <label>
              Dice
              <input type="number" min="-5" max="5" value={draft.modifierValue} onChange={event => setDraft(current => ({ ...current, modifierValue: event.target.value }))} />
            </label>
            <label>
              Reason
              <input value={draft.modifierReason} onChange={event => setDraft(current => ({ ...current, modifierReason: event.target.value }))} />
            </label>
          </fieldset>
          <button type="submit" className="ui-button ui-button--primary" disabled={disabled || !actor?.id || draft.name.trim().length < 1 || draft.source.trim().length < 3}>
            Add to character
          </button>
        </form>
      </details>

      {history.length > 0 && (
        <div className="character-effect-history">
          <button type="button" onClick={() => setShowHistory(value => !value)}>
            {showHistory ? 'Hide' : 'Show'} resolved history ({history.length})
          </button>
          {showHistory && history.map(effect => (
            <EffectCard key={effect.id} effect={effect} disabled={disabled} onResolve={onResolve} />
          ))}
        </div>
      )}
    </section>
  );
}
