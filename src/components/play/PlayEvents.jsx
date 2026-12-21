export function SceneTransitionEvent({
  location,
  summary,
  worldShift,
  onDismiss,
}) {
  return (
    <article className="play-event play-event--scene" data-event-kind="scene-transition">
      <div className="play-event__heading">
        <div>
          <p className="play-event__label">Scene update</p>
          <h3>{location}</h3>
        </div>
        <button type="button" onClick={onDismiss} className="play-event__dismiss">Dismiss</button>
      </div>
      <p className="play-event__prose">{summary}</p>
      {worldShift && worldShift !== summary && <p className="play-event__aside">World shift: {worldShift}</p>}
    </article>
  );
}

export function StateChangeToast({ updates, describeUpdate, onDismiss }) {
  if (!updates?.length) return null;

  const visibleUpdates = updates.slice(0, 3);
  const remainingCount = updates.length - visibleUpdates.length;

  return (
    <article className="app-toast app-toast--world" role="status" data-event-kind="world-consequence">
      <div className="app-toast__heading">
        <p className="app-toast__label">The world remembers</p>
        <button type="button" onClick={onDismiss} aria-label="Dismiss state changes">Dismiss</button>
      </div>
      <h3>{updates.length} state change{updates.length === 1 ? '' : 's'} recorded</h3>
      <ul>
        {visibleUpdates.map((update, index) => <li key={`${update.type}-${index}`}>{describeUpdate(update)}</li>)}
      </ul>
      {remainingCount > 0 && <p className="app-toast__more">+{remainingCount} more in the campaign audit</p>}
    </article>
  );
}

export function PendingRollEvent({
  pendingRoll,
  labels,
  values,
  onChange,
  onSubmit,
  loading,
}) {
  if (!pendingRoll) return null;

  const isSpecialCheck = pendingRoll.requestKind === 'rouse_check';
  const isBeastResistance = pendingRoll.activation?.kind === 'beast_frenzy_resistance';
  const isConflictCheck = pendingRoll.activation?.kind === 'conflict_opposed_check';

  return (
    <article className="play-event play-event--mechanic" data-event-kind="roll-request" aria-label="Pending roll">
      <div className="play-event__heading">
        <div>
          <p className="play-event__label">Mechanic required</p>
          <h3>{isSpecialCheck ? labels.specialCheck : isBeastResistance ? 'Frenzy resistance' : isConflictCheck ? 'Opposed conflict roll' : 'Physical roll'}</h3>
        </div>
        <span className="play-event__required">Resolve to continue</span>
      </div>
      {pendingRoll.setupNarration && <p className="play-event__prose">{pendingRoll.setupNarration}</p>}
      {isSpecialCheck ? (
        <>
          <p className="play-event__instructions">
            Roll one {labels.specialDie} for {pendingRoll.poolDescription || pendingRoll.label}. Enter 6–10 for success or 1–5 for failure. A zero represents the ten face.
          </p>
          <div className="play-roll-fields play-roll-fields--special">
            <label>
              {labels.specialDie}
              <input value={values.normal} onChange={event => onChange('normal', event.target.value)} disabled={loading} placeholder="Example: 6" />
            </label>
            <button type="button" onClick={onSubmit} disabled={loading}>Submit {labels.specialCheck}</button>
          </div>
        </>
      ) : (
        <>
          <p className="play-event__instructions">
            {isBeastResistance
              ? `Roll ${pendingRoll.poolDescription}. Difficulty ${pendingRoll.difficulty}. Use ${pendingRoll.normalDice} regular dice; Hunger dice do not apply.`
              : isConflictCheck
                ? `Roll ${pendingRoll.poolDescription}. This result will be compared with the opposition; there is no fixed Difficulty. Total pool: ${pendingRoll.totalDice}; keep ${pendingRoll.hungerDice} ${labels.hungerDice} separate.`
                : `Roll ${pendingRoll.poolDescription}. Difficulty ${pendingRoll.difficulty ?? 'none'}. Total pool: ${pendingRoll.totalDice}; keep ${pendingRoll.hungerDice} ${labels.hungerDice} separate.`}
          </p>
          <div className="play-roll-fields">
            <label>
              Regular dice ({pendingRoll.normalDice})
              <input value={values.normal} onChange={event => onChange('normal', event.target.value)} disabled={loading} placeholder="Example: 7, 4, 9, 0" />
            </label>
            {!isBeastResistance && (
              <label>
                {labels.hungerDice} ({pendingRoll.hungerDice})
                <input value={values.hunger} onChange={event => onChange('hunger', event.target.value)} disabled={loading} placeholder="Example: 1" />
              </label>
            )}
            <label>
              Difficulty
              <input value={values.difficulty} onChange={event => onChange('difficulty', event.target.value)} disabled={loading} placeholder={`${pendingRoll.difficulty ?? 'optional'}`} />
            </label>
          </div>
          <button type="button" className="play-roll-submit" onClick={onSubmit} disabled={loading}>{isBeastResistance ? 'Submit resistance roll' : isConflictCheck ? 'Submit opposed roll' : 'Submit physical roll'}</button>
        </>
      )}
    </article>
  );
}

export function PendingTurnReviewEvent({
  review,
  describeUpdate,
  onApprove,
  onReject,
  loading,
}) {
  if (!review) return null;

  return (
    <article className="play-event play-event--review" data-event-kind="turn-review" aria-label="High-risk turn awaiting GM review">
      <div className="play-event__heading">
        <div>
          <p className="play-event__label">GM review required</p>
          <h3>Consequential turn paused</h3>
        </div>
        <span className="play-event__required">Nothing committed yet</span>
      </div>
      <p className="play-event__instructions">
        Review the proposed narration and state changes. Approving commits both together; rejecting discards the proposal and keeps the current world state.
      </p>
      <div className="play-review-risks" aria-label="Review reasons">
        {(review.risks || []).map(risk => (
          <div key={risk.type}>
            <strong>{risk.title}</strong>
            <span>{risk.reason}</span>
          </div>
        ))}
      </div>
      <details className="play-review-proposal" open>
        <summary>Proposed narration</summary>
        <p>{review.storytellerReply}</p>
      </details>
      {review.acceptedUpdates?.length > 0 && (
        <details className="play-review-proposal">
          <summary>Proposed world changes ({review.acceptedUpdates.length})</summary>
          <ul>
            {review.acceptedUpdates.map((update, index) => (
              <li key={`${update.type}-${index}`}>{describeUpdate(update)}</li>
            ))}
          </ul>
        </details>
      )}
      <div className="play-review-actions">
        <button type="button" onClick={onReject} disabled={loading} className="play-review-reject">Reject turn</button>
        <button type="button" onClick={onApprove} disabled={loading} className="play-review-approve">Approve and commit</button>
      </div>
    </article>
  );
}

export function PendingBeastTriggerEvent({ trigger, onReview }) {
  if (!trigger || trigger.status !== 'pending') return null;
  return (
    <article className="play-event play-event--review" data-event-kind="beast-trigger" aria-label="Beast trigger awaiting Storyteller review">
      <div className="play-event__heading">
        <div><p className="play-event__label">The Beast stirs</p><h3>Possible {trigger.beastKind}</h3></div>
        <span className="play-event__required">Storyteller decision</span>
      </div>
      <p className="play-event__prose">{trigger.source}</p>
      <p className="play-event__instructions">This is not active yet. Review the trigger before continuing play.</p>
      <button type="button" className="play-roll-submit" onClick={() => onReview(trigger)}>Review Beast trigger</button>
    </article>
  );
}
