import { Panel, TitleStrip } from './ui/primitives';

export default function CampaignHeader({
  title,
  campaignName,
  sessionTitle,
  location,
  campaignTime,
  resourceLabel,
  resourceValue,
  pressure,
  summary,
  compact = false,
}) {
  const stats = [
    { label: 'Location', value: location },
    { label: 'Time', value: campaignTime },
    { label: resourceLabel, value: resourceValue, className: 'text-amber-200' },
    { label: 'Pressure', value: pressure, className: 'text-red-200' },
  ];

  return (
    <Panel as="header" className={`campaign-header${compact ? ' campaign-header--compact' : ''}`}>
      <TitleStrip>AI Storyteller</TitleStrip>
      <div className="campaign-header__body">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="campaign-header__eyebrow">Chronicle in progress</p>
            <h1 className="campaign-header__title">{title}</h1>
            <p className="mt-2 text-sm text-[var(--ui-muted)]">{campaignName} / {sessionTitle}</p>
          </div>
          <div className="campaign-header__stats">
            {stats.map(stat => (
              <div key={stat.label} className="campaign-header__stat">
                <p className="campaign-header__stat-label">{stat.label}</p>
                <p className={`campaign-header__stat-value ${stat.className || ''}`} title={stat.value}>{stat.value}</p>
              </div>
            ))}
          </div>
        </div>
        <div className="mt-4 border-t border-[var(--ui-line)] pt-3">
          <p className="max-w-3xl text-sm leading-relaxed text-zinc-300">{summary}</p>
        </div>
      </div>
    </Panel>
  );
}
