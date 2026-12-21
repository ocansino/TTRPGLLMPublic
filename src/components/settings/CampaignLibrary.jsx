function formatUpdatedAt(value) {
  if (!value) return 'Unknown';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString([], {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export default function CampaignLibrary({
  campaigns = [],
  selectedCampaignId = '',
  busy = false,
  onOpen,
  onArchive,
  onExport,
}) {
  return (
    <section className="mb-4 rounded-xl border border-red-950/60 bg-black/45 p-3 shadow-lg shadow-red-950/10 backdrop-blur" aria-label="Campaign library">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs uppercase tracking-[0.22em] text-red-300">Campaign library</p>
          <h2 className="mt-1 text-lg font-bold text-zinc-100">Saved chronicles</h2>
          <p className="mt-1 text-sm text-zinc-400">Open, export, or archive campaigns without replacing their saved state.</p>
        </div>
        <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">{campaigns.length} saved</p>
      </div>

      {campaigns.length === 0 ? (
        <p className="rounded border border-zinc-800 bg-zinc-950/70 p-3 text-sm text-zinc-400">No saved campaigns were found.</p>
      ) : (
        <div className="grid gap-2 lg:grid-cols-2">
          {campaigns.map(campaign => {
            const selected = campaign.id === selectedCampaignId || campaign.isSelected;
            const archived = campaign.status === 'archived';
            return (
              <article
                key={campaign.id}
                className={`rounded-lg border p-3 ${selected ? 'border-red-500/70 bg-red-950/30' : 'border-zinc-800 bg-zinc-950/70'}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate font-semibold text-zinc-100">{campaign.name}</h3>
                    <p className="mt-0.5 text-xs text-zinc-400">{campaign.gameSystemLabel || campaign.gameSystem?.label || campaign.gamePackageId}</p>
                  </div>
                  <span className={`shrink-0 rounded-full border px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] ${selected ? 'border-red-500/60 bg-red-950 text-red-100' : archived ? 'border-zinc-700 text-zinc-400' : 'border-emerald-800 text-emerald-300'}`}>
                    {selected ? 'Current' : archived ? 'Archived' : 'Saved'}
                  </span>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-2 text-xs text-zinc-400">
                  <div>
                    <dt className="uppercase tracking-[0.12em] text-zinc-600">Sessions</dt>
                    <dd className="mt-0.5 text-zinc-300">{campaign.sessionCount ?? 0}</dd>
                  </div>
                  <div>
                    <dt className="uppercase tracking-[0.12em] text-zinc-600">Updated</dt>
                    <dd className="mt-0.5 text-zinc-300">{formatUpdatedAt(campaign.updatedAt)}</dd>
                  </div>
                </dl>
                <div className="mt-3 flex flex-wrap gap-2">
                  {!selected && (
                    <button type="button" onClick={() => onOpen?.(campaign.id)} disabled={busy} className="rounded border border-red-700 bg-red-950/60 px-3 py-1.5 text-xs font-semibold text-red-100 hover:border-red-500 disabled:opacity-50">
                      {archived ? 'Resume' : 'Open'}
                    </button>
                  )}
                  <button type="button" onClick={() => onExport?.(campaign)} disabled={busy} className="rounded border border-zinc-700 px-3 py-1.5 text-xs text-zinc-200 hover:border-red-500 disabled:opacity-50">
                    Export
                  </button>
                  {!selected && !archived && (
                    <button type="button" onClick={() => onArchive?.(campaign.id)} disabled={busy} className="rounded border border-zinc-800 px-3 py-1.5 text-xs text-zinc-400 hover:border-zinc-600 hover:text-zinc-200 disabled:opacity-50">
                      Archive
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
