export function formatCampaignTime(value, locale = undefined) {
  if (!value) return 'Time unknown';

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);

  const timestamp = String(value);
  const zonedTimestamp = timestamp.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/,
  );
  const displayDate = zonedTimestamp
    ? new Date(Date.UTC(
      Number(zonedTimestamp[1]),
      Number(zonedTimestamp[2]) - 1,
      Number(zonedTimestamp[3]),
      Number(zonedTimestamp[4]),
      Number(zonedTimestamp[5]),
      Number(zonedTimestamp[6] || 0),
      Number(String(zonedTimestamp[7] || '').padEnd(3, '0') || 0),
    ))
    : date;
  const zoneLabel = zonedTimestamp
    ? (zonedTimestamp[8] === 'Z' ? 'UTC' : `UTC${zonedTimestamp[8]}`)
    : 'UTC';

  const formatted = new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(displayDate);

  return `${formatted} ${zoneLabel}`;
}

export function compactParticipants(participants = []) {
  return participants
    .map(participant => typeof participant === 'string' ? participant : participant?.name)
    .filter(Boolean);
}
