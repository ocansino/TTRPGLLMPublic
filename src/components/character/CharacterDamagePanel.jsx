import { useEffect, useMemo, useState } from 'react';

const defaultDraft = {
  tracker: 'health',
  damageType: 'superficial',
  amount: '1',
  halveSuperficial: true,
  reason: '',
};

function damagePreview(actor, draft, configuration) {
  const resources = actor?.resources || {};
  const limits = actor?.sheetSummary?.limits || {};
  const isHealth = draft.tracker === 'health';
  const superficial = Number(isHealth ? resources.superficialHealth : resources.superficialWillpower) || 0;
  const aggravated = Number(isHealth ? resources.aggravatedHealth : resources.aggravatedWillpower) || 0;
  const max = Number(isHealth ? limits.maxHealth : limits.maxWillpower) || 20;
  const rawDamage = Math.max(0, Number(draft.amount) || 0);
  const shouldHalve = draft.damageType === 'superficial'
    && configuration.superficialHalving
    && draft.halveSuperficial;
  const markedDamage = shouldHalve ? Math.ceil(rawDamage / 2) : rawDamage;
  const empty = Math.max(0, max - superficial - aggravated);
  const markedInEmptyBoxes = Math.min(markedDamage, empty);
  let nextSuperficial = superficial + (draft.damageType === 'superficial' ? markedInEmptyBoxes : 0);
  let nextAggravated = aggravated + (draft.damageType === 'aggravated' ? markedInEmptyBoxes : 0);
  const excess = markedDamage - markedInEmptyBoxes;
  const convertedToAggravated = configuration.overflowConvertsToAggravated
    ? Math.min(excess, nextSuperficial)
    : 0;
  nextSuperficial -= convertedToAggravated;
  nextAggravated += convertedToAggravated;
  return {
    rawDamage,
    markedDamage,
    convertedToAggravated,
    overflow: Math.max(0, excess - convertedToAggravated),
    superficial: nextSuperficial,
    aggravated: nextAggravated,
    max,
    aggravatedTrackFull: nextAggravated >= max,
  };
}

export default function CharacterDamagePanel({
  actor,
  configuration = {},
  disabled = false,
  pending = false,
  onApply = () => {},
}) {
  const [draft, setDraft] = useState(defaultDraft);
  const preview = useMemo(
    () => damagePreview(actor, draft, configuration),
    [actor, configuration, draft],
  );

  useEffect(() => {
    setDraft(defaultDraft);
  }, [actor?.id]);

  const update = (field, value) => setDraft(current => ({ ...current, [field]: value }));
  const submit = event => {
    event.preventDefault();
    onApply({
      actorId: actor.id,
      tracker: draft.tracker,
      damageType: draft.damageType,
      amount: Number(draft.amount),
      halveSuperficial: draft.damageType === 'superficial' ? draft.halveSuperficial : false,
      reason: draft.reason.trim(),
      visibility: 'player',
    });
  };
  const valid = Number.isInteger(Number(draft.amount))
    && Number(draft.amount) >= 1
    && Number(draft.amount) <= 20
    && draft.reason.trim().length >= 3;

  return (
    <section className="character-damage-panel" aria-label={`${actor?.name || 'Character'} damage procedure`}>
      <div className="character-damage-panel__heading">
        <div><p>Rules procedure</p><h3>Apply damage</h3></div>
        <span>Audited</span>
      </div>
      <p className="character-damage-panel__intro">
        Record the harm before changing the tracker. The preview applies this game system&apos;s halving and full-track rules.
      </p>
      <form onSubmit={submit} className="character-damage-form">
        <label>
          Damage tracker
          <select value={draft.tracker} onChange={event => update('tracker', event.target.value)}>
            <option value="health">Health</option>
            <option value="willpower">Willpower</option>
          </select>
        </label>
        <label>
          Damage type
          <select value={draft.damageType} onChange={event => update('damageType', event.target.value)}>
            <option value="superficial">Superficial</option>
            <option value="aggravated">Aggravated</option>
          </select>
        </label>
        <label>
          Raw damage
          <input type="number" min="1" max="20" step="1" value={draft.amount} onChange={event => update('amount', event.target.value)} />
        </label>
        <label className="character-damage-form__reason">
          Damage source or reason
          <input value={draft.reason} onChange={event => update('reason', event.target.value)} placeholder="Fall, weapon, failed contest…" />
        </label>
        {draft.damageType === 'superficial' && configuration.superficialHalving && (
          <label className="character-damage-form__checkbox">
            <input type="checkbox" checked={draft.halveSuperficial} onChange={event => update('halveSuperficial', event.target.checked)} />
            Apply standard superficial halving (round up)
          </label>
        )}
        <div className="character-damage-preview" aria-live="polite">
          <div><span>Tracker marks</span><strong>{preview.rawDamage} raw → {preview.markedDamage} marked</strong></div>
          <div><span>Result</span><strong>{preview.superficial}S / {preview.aggravated}A of {preview.max}</strong></div>
          {preview.convertedToAggravated > 0 && <p>{preview.convertedToAggravated} superficial damage will convert to aggravated damage.</p>}
          {preview.overflow > 0 && <p>{preview.overflow} damage cannot be marked because the tracker is full.</p>}
          {preview.aggravatedTrackFull && <p className="character-damage-preview__danger">The aggravated tracker will be full.</p>}
        </div>
        <button type="submit" className="ui-button ui-button--primary" disabled={disabled || pending || !valid}>
          Apply damage
        </button>
      </form>
    </section>
  );
}
