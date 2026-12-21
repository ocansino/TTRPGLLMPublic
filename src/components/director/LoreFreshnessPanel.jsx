const freshnessStyles = {
  fresh: 'border-emerald-800 text-emerald-300',
  changed: 'border-amber-700 text-amber-300',
  missing: 'border-red-700 text-red-300',
  unavailable: 'border-red-800 text-red-300',
  unverifiable: 'border-zinc-700 text-zinc-400',
};

export default function LoreFreshnessPanel({
  sources = [],
  preview = null,
  onPreview = () => {},
  onApply = () => {},
  onCancel = () => {},
  loading = false,
}) {
  const counts = sources.reduce((result, source) => {
    const status = source.freshness?.status || 'unverifiable';
    result[status] = (result[status] || 0) + 1;
    return result;
  }, {});

  return (
    <section id="director-lore-sources" className="mt-3 rounded border border-zinc-700 bg-zinc-950/70 p-3" aria-label="Lore freshness">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-zinc-100">Lore source freshness</h2>
          <p className="mt-1 text-xs text-zinc-500">Project lore files are compared with the campaign copies used for retrieval.</p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          {counts.fresh > 0 && <span className="rounded-full border border-emerald-800 px-2 py-1 text-emerald-300">{counts.fresh} fresh</span>}
          {counts.changed > 0 && <span className="rounded-full border border-amber-700 px-2 py-1 text-amber-300">{counts.changed} changed</span>}
          {counts.missing > 0 && <span className="rounded-full border border-red-700 px-2 py-1 text-red-300">{counts.missing} missing</span>}
          {counts.unverifiable > 0 && <span className="rounded-full border border-zinc-700 px-2 py-1 text-zinc-400">{counts.unverifiable} campaign-only</span>}
        </div>
      </div>

      <div className="mt-3 grid gap-2">
        {sources.map(source => {
          const status = source.freshness?.status || 'unverifiable';
          return (
            <article key={source.id || source.logicalPath} className="rounded border border-zinc-800 bg-black/40 p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-zinc-100">{source.title || source.logicalPath}</p>
                  <p className="text-xs text-zinc-500">{source.logicalPath} · {source.kind} · {source.chunkCount} chunks</p>
                  {source.freshness?.sourceFilePath && <p className="mt-1 text-xs text-zinc-600">{source.freshness.sourceFilePath}</p>}
                </div>
                <span className={`rounded-full border px-2 py-1 text-[0.65rem] font-semibold uppercase tracking-[0.14em] ${freshnessStyles[status] || freshnessStyles.unverifiable}`}>
                  {status}
                </span>
              </div>
              <p className="mt-2 text-xs text-zinc-400">{source.freshness?.explanation}</p>
              {source.tags?.length > 0 && <p className="mt-2 text-xs text-zinc-500">Tags: {source.tags.join(', ')}</p>}
              {status === 'changed' && (
                <button
                  type="button"
                  onClick={() => onPreview(source)}
                  disabled={loading}
                  className="mt-3 rounded border border-amber-700 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-950/30 disabled:opacity-50"
                >
                  Review file changes
                </button>
              )}
            </article>
          );
        })}
        {!sources.length && <p className="text-sm text-zinc-500">No lore sources are stored for this campaign.</p>}
      </div>

      {preview && (
        <section className="mt-4 rounded border border-amber-800 bg-amber-950/15 p-3" aria-label="Lore refresh preview">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">Reviewed refresh</p>
              <h3 className="mt-1 font-semibold text-zinc-100">{preview.source.title}</h3>
              <p className="mt-1 text-xs text-zinc-400">
                {preview.previousChunkCount} stored chunks → {preview.nextChunkCount} proposed chunks · {preview.changedSectionCount} changed sections
              </p>
            </div>
            <button type="button" onClick={onCancel} className="rounded border border-zinc-700 px-3 py-2 text-xs text-zinc-300 hover:border-zinc-500">
              Cancel
            </button>
          </div>
          <div className="mt-3 space-y-2">
            {(preview.changes || []).filter(change => change.status !== 'unchanged').map(change => (
              <article key={change.key} className="rounded border border-zinc-800 bg-black/35 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-zinc-200">{change.title}</p>
                  <span className="text-xs font-semibold uppercase tracking-wide text-amber-300">{change.status}</span>
                </div>
                <div className="mt-2 grid gap-2 lg:grid-cols-2">
                  {change.before && (
                    <div className="rounded border border-red-950/70 bg-red-950/10 p-2">
                      <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-red-300">Stored campaign copy</p>
                      <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-zinc-400">{change.before}</p>
                    </div>
                  )}
                  {change.after && (
                    <div className="rounded border border-emerald-950/70 bg-emerald-950/10 p-2">
                      <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-emerald-300">Current project file</p>
                      <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-zinc-300">{change.after}</p>
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
          <button
            type="button"
            onClick={() => onApply(preview)}
            disabled={loading}
            className="mt-3 rounded bg-amber-800 px-3 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
          >
            {loading ? 'Refreshing…' : 'Apply reviewed refresh'}
          </button>
        </section>
      )}
    </section>
  );
}
