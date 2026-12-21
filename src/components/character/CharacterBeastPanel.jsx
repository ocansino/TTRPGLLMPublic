import { useEffect, useMemo, useState } from 'react';

const blankDraft = {
  beastKind: 'compulsion',
  triggerCategory: 'high_hunger',
  compulsionKey: 'hunger',
  frenzyType: 'hunger',
  difficulty: '2',
  poolDice: '',
  source: '',
  visibility: 'player',
};

const triggerLabel = (configuration, key) => configuration.triggerCategories
  ?.find(item => item.key === key)?.label || String(key || 'Beast trigger').replace(/_/g, ' ');

export default function CharacterBeastPanel({
  actor,
  configuration,
  triggers = [],
  disabled = false,
  pending = false,
  onCreate = () => {},
  onResolve = () => {},
}) {
  const [draft, setDraft] = useState(blankDraft);
  const [choices, setChoices] = useState({});
  const actorTriggers = triggers.filter(trigger => trigger.actorEntityId === actor?.id);
  const openTriggers = actorTriggers.filter(trigger => ['pending', 'resistance_pending'].includes(trigger.status));
  const history = actorTriggers.filter(trigger => !['pending', 'resistance_pending'].includes(trigger.status));
  const suggestedPool = useMemo(() => {
    const willpower = Number(actor?.sheetSummary?.limits?.maxWillpower) || 1;
    const humanity = Number(actor?.sheetSummary?.identity?.humanity ?? actor?.metadata?.humanity ?? 7);
    return willpower + Math.floor(humanity / 3);
  }, [actor]);

  useEffect(() => {
    setDraft(blankDraft);
    setChoices({});
  }, [actor?.id]);

  if (!configuration) return null;
  const updateDraft = (field, value) => setDraft(current => ({ ...current, [field]: value }));
  const updateChoice = (triggerId, field, value) => setChoices(current => ({
    ...current,
    [triggerId]: { ...(current[triggerId] || {}), [field]: value },
  }));
  const submit = event => {
    event.preventDefault();
    onCreate({
      actorId: actor.id,
      beastKind: draft.beastKind,
      triggerCategory: draft.triggerCategory,
      compulsionKey: draft.compulsionKey,
      frenzyType: draft.frenzyType,
      difficulty: draft.beastKind === 'frenzy' ? Number(draft.difficulty) : undefined,
      poolDice: draft.beastKind === 'frenzy' && draft.poolDice !== '' ? Number(draft.poolDice) : undefined,
      source: draft.source.trim(),
      visibility: draft.visibility,
    });
    setDraft(blankDraft);
  };
  const setKind = beastKind => setDraft(current => ({
    ...current,
    beastKind,
    triggerCategory: beastKind === 'frenzy' ? 'hunger_frenzy' : 'high_hunger',
  }));

  return (
    <section className="character-beast-panel" aria-label={`${actor?.name || 'Character'} Beast procedures`}>
      <div className="character-beast-panel__heading">
        <div><p>Storyteller review</p><h3>The Beast</h3></div>
        <span>{openTriggers.length} unresolved</span>
      </div>
      <p className="character-beast-panel__intro">
        A trigger is only a warning until the Storyteller confirms it. Frenzy resistance remains a player-owned physical roll.
      </p>

      <div className="character-beast-list">
        {openTriggers.map(trigger => {
          const choice = choices[trigger.id] || {};
          return (
            <article key={trigger.id} className="character-beast-card">
              <header>
                <div><span>{triggerLabel(configuration, trigger.triggerCategory)}</span><h4>Possible {trigger.beastKind}</h4></div>
                <strong>{trigger.status === 'resistance_pending' ? 'Roll pending' : 'Review'}</strong>
              </header>
              <p>{trigger.source}</p>
              {trigger.beastKind === 'frenzy' && (
                <dl>
                  <div><dt>Type</dt><dd>{configuration.frenzyTypes?.find(item => item.key === trigger.frenzyType)?.label || trigger.frenzyType}</dd></div>
                  <div><dt>Resistance</dt><dd>{trigger.poolDice} regular dice · Difficulty {trigger.difficulty}</dd></div>
                </dl>
              )}
              {trigger.status === 'pending' && trigger.beastKind === 'compulsion' && (
                <label>
                  Compulsion
                  <select value={choice.compulsionKey || trigger.compulsionKey || 'hunger'} onChange={event => updateChoice(trigger.id, 'compulsionKey', event.target.value)}>
                    {configuration.compulsions?.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
                  </select>
                </label>
              )}
              {trigger.status === 'pending' && (
                <>
                  <label>
                    Dismissal reason
                    <input value={choice.resolution || ''} onChange={event => updateChoice(trigger.id, 'resolution', event.target.value)} placeholder="Why does this trigger not activate?" />
                  </label>
                  <div className="character-beast-card__actions">
                    <button type="button" onClick={() => onResolve(trigger.id, { action: 'dismiss', resolution: choice.resolution || '' })} disabled={disabled || pending || (choice.resolution?.trim().length || 0) < 3}>Dismiss</button>
                    {trigger.beastKind === 'compulsion' ? (
                      <button type="button" onClick={() => onResolve(trigger.id, { action: 'activate', compulsionKey: choice.compulsionKey || trigger.compulsionKey || 'hunger' })} disabled={disabled || pending}>Activate Compulsion</button>
                    ) : <>
                      <button type="button" onClick={() => onResolve(trigger.id, { action: 'succumb' })} disabled={disabled || pending}>Succumb</button>
                      <button type="button" onClick={() => onResolve(trigger.id, { action: 'resist' })} disabled={disabled || pending}>Roll resistance</button>
                    </>}
                  </div>
                </>
              )}
            </article>
          );
        })}
        {!openTriggers.length && <p className="character-empty">No unresolved Beast trigger.</p>}
      </div>

      <details className="character-beast-create">
        <summary>Raise Beast trigger</summary>
        <form onSubmit={submit}>
          <label>
            Procedure
            <select value={draft.beastKind} onChange={event => setKind(event.target.value)}>
              <option value="compulsion">Compulsion review</option>
              <option value="frenzy">Frenzy check</option>
            </select>
          </label>
          <label>
            Trigger
            <select value={draft.triggerCategory} onChange={event => updateDraft('triggerCategory', event.target.value)}>
              {configuration.triggerCategories?.filter(item => item.beastKind === draft.beastKind || item.beastKind === 'either').map(item => (
                <option key={item.key} value={item.key}>{item.label}</option>
              ))}
            </select>
          </label>
          {draft.beastKind === 'compulsion' ? (
            <label>
              Suggested Compulsion
              <select value={draft.compulsionKey} onChange={event => updateDraft('compulsionKey', event.target.value)}>
                {configuration.compulsions?.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
              </select>
            </label>
          ) : <>
            <label>
              Frenzy type
              <select value={draft.frenzyType} onChange={event => updateDraft('frenzyType', event.target.value)}>
                {configuration.frenzyTypes?.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
              </select>
            </label>
            <label>
              Difficulty
              <input type="number" min="1" max="5" value={draft.difficulty} onChange={event => updateDraft('difficulty', event.target.value)} />
            </label>
            <label>
              Resistance pool
              <input type="number" min="1" max="20" value={draft.poolDice} onChange={event => updateDraft('poolDice', event.target.value)} placeholder={`Suggested ${suggestedPool}`} />
            </label>
          </>}
          <label className="character-beast-create__wide">
            Concrete source
            <input value={draft.source} onChange={event => updateDraft('source', event.target.value)} placeholder="What provoked the Beast right now?" required />
          </label>
          <button type="submit" className="ui-button ui-button--primary" disabled={disabled || pending || !actor?.id || draft.source.trim().length < 3 || openTriggers.length > 0}>
            Create Storyteller review
          </button>
        </form>
      </details>

      {history.length > 0 && <p className="character-beast-history">{history.length} prior Beast decision{history.length === 1 ? '' : 's'} recorded in the consequence trail.</p>}
    </section>
  );
}
