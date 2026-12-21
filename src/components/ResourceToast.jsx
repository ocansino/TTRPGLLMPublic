export default function ResourceToast({ toast }) {
  if (!toast) return null;

  const toneClass = toast.tone === 'danger'
    ? 'border-red-500/70 bg-red-950/95 text-red-50'
    : toast.tone === 'steady'
      ? 'border-sky-500/70 bg-sky-950/95 text-sky-50'
      : 'border-amber-500/70 bg-amber-950/95 text-amber-50';

  return (
    <div role="status" className={`app-toast app-toast--resource rounded border p-4 shadow-2xl backdrop-blur ${toneClass}`}>
      <p className="text-xs uppercase tracking-[0.2em] opacity-80">The Beast</p>
      <p className="mt-1 font-semibold">{toast.title}</p>
      <p className="mt-1 text-sm opacity-90">{toast.body}</p>
    </div>
  );
}
