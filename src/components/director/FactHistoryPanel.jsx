import { formatCampaignTime } from '../../utils/playPresentation';

export default function FactHistoryPanel({ facts = [] }) {
  return (
    <details className="mt-3 rounded border border-zinc-700 bg-zinc-950/70 p-3">
      <summary className="cursor-pointer font-semibold text-zinc-200">
        Fact history ({facts.length})
      </summary>
      <ol className="mt-3 space-y-2">
        {facts.map(fact => (
          <li key={fact.id} className="rounded border border-zinc-800 bg-black/35 p-3 text-sm text-zinc-300">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p>{fact.content}</p>
              <span className="rounded-full border border-zinc-700 px-2 py-1 text-[0.6rem] font-semibold uppercase tracking-[0.14em] text-zinc-400">{fact.status}</span>
            </div>
            <p className="mt-1 text-xs text-zinc-500">{fact.subject} · {fact.predicate} · {fact.visibility}</p>
            {(fact.effectiveFrom || fact.effectiveUntil || fact.staleAt) && (
              <p className="mt-1 text-xs text-zinc-500">
                {fact.effectiveFrom ? `From ${formatCampaignTime(fact.effectiveFrom)}` : 'Immediately effective'}
                {fact.effectiveUntil ? ` · Until ${formatCampaignTime(fact.effectiveUntil)}` : ''}
                {fact.staleAt ? ` · Stale ${formatCampaignTime(fact.staleAt)}` : ''}
              </p>
            )}
            {fact.staleReason && <p className="mt-1 text-xs text-amber-300">{fact.staleReason}</p>}
            {fact.supersedesFactId && <p className="mt-1 text-xs text-zinc-600">Replaces fact {fact.supersedesFactId.slice(0, 8)}</p>}
          </li>
        ))}
        {!facts.length && <li className="text-sm text-zinc-500">No fact history has been recorded yet.</li>}
      </ol>
    </details>
  );
}
