import { formatCampaignTime } from '../../utils/playPresentation';

const priorityStyles = {
  critical: 'border-red-600 bg-red-950/35 text-red-200',
  high: 'border-orange-700 bg-orange-950/25 text-orange-200',
  medium: 'border-amber-800 bg-amber-950/20 text-amber-200',
  low: 'border-zinc-700 bg-zinc-950/50 text-zinc-300',
};

const groupLabel = {
  knowledge: 'Knowledge',
  characters: 'Characters',
  planning: 'Planning',
  audit: 'Audit',
};

export default function AttentionInbox({
  items = [],
  summary = {},
  onReview = () => {},
  onAcknowledge = () => {},
  loading = false,
}) {
  const priority = summary.byPriority || {};

  return (
    <section id="director-attention" className="director-console-section rounded border border-red-900/70 bg-black/55 p-3" aria-label="GM attention inbox">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-red-300">GM attention</p>
          <h2 className="mt-1 text-xl font-black uppercase tracking-[0.1em] text-red-50">Review inbox</h2>
          <p className="mt-1 max-w-3xl text-sm text-zinc-400">
            One place for unresolved continuity, validation, planning, and generation issues. Notices do not change campaign truth by themselves.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="rounded-full border border-zinc-700 px-2 py-1 text-zinc-300">{summary.total || 0} open</span>
          {priority.critical > 0 && <span className="rounded-full border border-red-700 px-2 py-1 text-red-300">{priority.critical} critical</span>}
          {priority.high > 0 && <span className="rounded-full border border-orange-700 px-2 py-1 text-orange-300">{priority.high} high</span>}
          {priority.medium > 0 && <span className="rounded-full border border-amber-800 px-2 py-1 text-amber-300">{priority.medium} medium</span>}
        </div>
      </div>

      {items.length ? (
        <ol className="mt-4 space-y-3">
          {items.map(item => (
            <li key={item.id} className={`rounded border p-3 ${priorityStyles[item.priority] || priorityStyles.low}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full border border-current/35 px-2 py-0.5 text-[0.6rem] font-semibold uppercase tracking-[0.14em]">
                      {item.priority}
                    </span>
                    <span className="text-[0.65rem] font-semibold uppercase tracking-[0.14em] opacity-70">
                      {item.category}
                    </span>
                  </div>
                  <h3 className="mt-2 font-semibold text-current">{item.title}</h3>
                  <p className="mt-1 text-sm text-zinc-300">{item.summary}</p>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-400">{item.explanation}</p>
                  {item.createdAt && <p className="mt-2 text-[0.68rem] text-zinc-500">{formatCampaignTime(item.createdAt)}</p>}
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onReview(item)}
                    className="rounded border border-current/40 bg-black/25 px-3 py-2 text-xs font-semibold hover:bg-white/10"
                  >
                    Review in {groupLabel[item.group] || 'Director'}
                  </button>
                  {item.acknowledgeable && (
                    <button
                      type="button"
                      onClick={() => onAcknowledge(item)}
                      disabled={loading}
                      className="rounded border border-zinc-700 bg-black/25 px-3 py-2 text-xs font-semibold text-zinc-300 hover:border-zinc-500 disabled:opacity-50"
                    >
                      Dismiss notice
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <div className="mt-4 rounded border border-emerald-900/70 bg-emerald-950/15 p-4">
          <h3 className="font-semibold text-emerald-200">Inbox clear</h3>
          <p className="mt-1 text-sm text-zinc-400">No unresolved campaign-quality issues need GM review.</p>
        </div>
      )}
    </section>
  );
}
