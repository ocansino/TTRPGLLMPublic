import { createElement, useRef } from 'react';
import useDialogFocus from '../../hooks/useDialogFocus';

const joinClasses = (...values) => values.filter(Boolean).join(' ');

export function Panel({ as = 'section', tone = 'default', className = '', children, ...props }) {
  return createElement(
    as,
    { className: joinClasses('ui-panel', tone !== 'default' && `ui-panel--${tone}`, className), ...props },
    children,
  );
}

export function TitleStrip({ as = 'div', className = '', children, ...props }) {
  return createElement(as, { className: joinClasses('ui-title-strip', className), ...props }, children);
}

export function Button({ as = 'button', variant = 'secondary', size = 'default', className = '', children, ...props }) {
  const componentProps = as === 'button' && !props.type ? { type: 'button', ...props } : props;
  return createElement(
    as,
    {
      className: joinClasses(
        'ui-button',
        variant !== 'secondary' && `ui-button--${variant}`,
        size === 'compact' && 'ui-button--compact',
        className,
      ),
      ...componentProps,
    },
    children,
  );
}

export function TextInput({ className = '', ...props }) {
  return <input className={joinClasses('ui-input', className)} {...props} />;
}

export function SelectInput({ className = '', children, ...props }) {
  return <select className={joinClasses('ui-select', className)} {...props}>{children}</select>;
}

export function TextArea({ className = '', ...props }) {
  return <textarea className={joinClasses('ui-textarea', className)} {...props} />;
}

export function Badge({ tone = 'default', className = '', children, ...props }) {
  return (
    <span className={joinClasses('ui-badge', tone !== 'default' && `ui-badge--${tone}`, className)} {...props}>
      {children}
    </span>
  );
}

export function Tabs({ label, value, onChange, items, className = '' }) {
  return (
    <div className={joinClasses('ui-tabs', className)} role="tablist" aria-label={label}>
      {items.map(item => (
        <button
          key={item.value}
          type="button"
          role="tab"
          aria-selected={value === item.value}
          className="ui-tab"
          onClick={() => onChange(item.value)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function Dialog({ label, children, className = '', onWheel, open = true, onClose }) {
  const dialogRef = useRef(null);
  useDialogFocus(open, onClose, dialogRef);
  if (!open) return null;
  return (
    <div ref={dialogRef} tabIndex="-1" className="ui-dialog-backdrop" role="dialog" aria-modal="true" aria-label={label} onWheel={onWheel}>
      <div className={joinClasses('ui-panel', className)}>{children}</div>
    </div>
  );
}

export function EmptyState({ title, children, className = '' }) {
  return (
    <div className={joinClasses('ui-empty-state', className)}>
      <div>
        {title && <p className="font-semibold text-[var(--ui-bone)]">{title}</p>}
        {children && <div className="mt-2 text-sm">{children}</div>}
      </div>
    </div>
  );
}

export function LoadingState({ label = 'Loading campaign…', className = '' }) {
  return (
    <main className={joinClasses('story-app ui-loading-state', className)} aria-busy="true" aria-live="polite">
      <div>
        <div className="ui-loading-state__mark" aria-hidden="true" />
        <p className="mt-5 text-xs font-semibold uppercase tracking-[0.24em]">{label}</p>
        <div className="ui-loading-state__skeleton" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      </div>
    </main>
  );
}

export function CampaignLoadError({
  message = 'Unable to load the campaign.',
  onRetry,
  retrying = false,
}) {
  return (
    <main className="story-app ui-loading-state" role="alert" aria-live="assertive">
      <div>
        <div className="ui-loading-state__mark" aria-hidden="true" />
        <p className="mt-5 text-xs font-semibold uppercase tracking-[0.24em]">Campaign unavailable</p>
        <h1 className="mt-3 text-2xl font-semibold text-[var(--ui-bone)]">The chronicle could not be opened.</h1>
        <p className="mx-auto mt-3 max-w-xl text-sm text-[var(--ui-muted)]">{message}</p>
        <Button className="mt-5" variant="primary" onClick={onRetry} disabled={retrying}>
          {retrying ? 'Trying again…' : 'Try again'}
        </Button>
      </div>
    </main>
  );
}
