import { formatCampaignTime } from '../../utils/playPresentation';

const overlapLabel = (contradiction) => {
  if (!contradiction.overlapFrom && !contradiction.overlapUntil) return 'Their effective windows overlap indefinitely.';
  if (contradiction.overlapFrom && contradiction.overlapUntil) {
    return `Their effective windows overlap from ${formatCampaignTime(contradiction.overlapFrom)} until ${formatCampaignTime(contradiction.overlapUntil)}.`;
  }
  if (contradiction.overlapFrom) return `Their effective windows overlap after ${formatCampaignTime(contradiction.overlapFrom)}.`;
  return `Their effective windows overlap until ${formatCampaignTime(contradiction.overlapUntil)}.`;
};

export default function FactContradictionPanel({
  contradictions = [],
  onRetire = () => {},
  loading = false,
}) {
  if (!contradictions.length) {
    return (
      <section className="mt-3 rounded border border-emerald-900/70 bg-emerald-950/15 p-3" aria-label="Fact contradiction review">
        <h3 className="font-semibold text-emerald-200">No fact conflicts detected</h3>
        <p className="mt-1 text-sm text-zinc-400">Current and scheduled facts have compatible effective windows.</p>
      </section>
    );
  }

  return (
    <section className="mt-3 rounded border border-amber-800/80 bg-amber-950/15 p-3" aria-label="Fact contradiction review">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold text-amber-200">Fact conflicts need review</h3>
          <p className="mt-1 text-sm text-zinc-400">
            These records may both be true, but the system will not choose between them automatically.
          </p>
        </div>
        <span className="rounded-full border border-amber-800 px-2 py-1 text-xs font-semibold uppercase tracking-wide text-amber-300">
          {contradictions.length} {contradictions.length === 1 ? 'conflict' : 'conflicts'}
        </span>
      </div>
      <ol className="mt-3 space-y-3">
        {contradictions.map(contradiction => (
          <li key={contradiction.id} className="rounded border border-zinc-700 bg-zinc-950/70 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full border px-2 py-1 text-[0.6rem] font-semibold uppercase tracking-[0.14em] ${
                contradiction.severity === 'likely'
                  ? 'border-red-700 text-red-300'
                  : 'border-amber-700 text-amber-300'
              }`}>
                {contradiction.severity}
              </span>
              <p className="font-medium text-zinc-200">{contradiction.subject} · {contradiction.predicate}</p>
            </div>
            <p className="mt-2 text-sm text-zinc-400">{contradiction.reason}</p>
            <p className="mt-1 text-xs text-zinc-500">{overlapLabel(contradiction)}</p>
            <div className="mt-3 grid gap-2 lg:grid-cols-2">
              {(contradiction.facts || []).map(fact => (
                <article key={fact.id} className="rounded border border-zinc-800 bg-black/35 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm text-zinc-200">{fact.content}</p>
                    <span className="text-[0.6rem] font-semibold uppercase tracking-wide text-zinc-500">{fact.status}</span>
                  </div>
                  <p className="mt-2 text-xs text-zinc-500">
                    {fact.effectiveFrom ? `From ${formatCampaignTime(fact.effectiveFrom)}` : 'Effective immediately'}
                    {fact.effectiveUntil ? ` · Until ${formatCampaignTime(fact.effectiveUntil)}` : ''}
                  </p>
                  <button
                    type="button"
                    onClick={() => onRetire(fact.id)}
                    disabled={loading}
                    className="mt-3 rounded border border-zinc-700 px-3 py-2 text-xs font-semibold text-zinc-300 hover:border-red-700 hover:text-red-300 disabled:opacity-50"
                  >
                    Retire this record
                  </button>
                </article>
              ))}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
