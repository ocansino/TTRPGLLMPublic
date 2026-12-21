import { useEffect, useRef, useState } from 'react';

const workspaceItems = [
  { value: 'home', label: 'Home', compactLabel: 'Home' },
  { value: 'play', label: 'Play', compactLabel: 'Play' },
  { value: 'characters', label: 'Characters', compactLabel: 'PCs' },
  { value: 'world', label: 'World', compactLabel: 'World' },
  { value: 'chronicle', label: 'Chronicle', compactLabel: 'Log' },
  { value: 'director', label: 'Director', compactLabel: 'GM' },
  { value: 'settings', label: 'Settings', compactLabel: 'Setup' },
];

const mobilePrimaryItems = workspaceItems.slice(0, 4);
const mobileMoreItems = workspaceItems.slice(4);

function NavItem({ item, activeWorkspace, onNavigate }) {
  const isActive = activeWorkspace === item.value;
  return (
    <button
      type="button"
      onClick={() => onNavigate(item.value)}
      className="workspace-nav__item"
      aria-current={isActive ? 'page' : undefined}
    >
      <span className="workspace-nav__label workspace-nav__label--full">{item.label}</span>
      <span className="workspace-nav__label workspace-nav__label--compact">{item.compactLabel}</span>
    </button>
  );
}

function NavList({ className, label, activeWorkspace, onNavigate }) {
  return (
    <nav className={className} aria-label={label}>
      {workspaceItems.map(item => (
        <NavItem
          key={item.value}
          item={item}
          activeWorkspace={activeWorkspace}
          onNavigate={onNavigate}
        />
      ))}
    </nav>
  );
}

export default function WorkspaceNav({ activeWorkspace, onNavigate }) {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreMenuRef = useRef(null);
  const moreButtonRef = useRef(null);
  const moreIsActive = mobileMoreItems.some(item => item.value === activeWorkspace);

  useEffect(() => {
    if (!moreOpen) return undefined;
    moreMenuRef.current?.querySelector('button')?.focus();
    const handleKeyDown = event => {
      if (event.key !== 'Escape') return;
      setMoreOpen(false);
      moreButtonRef.current?.focus();
    };
    const handlePointerDown = event => {
      if (moreMenuRef.current?.contains(event.target) || moreButtonRef.current?.contains(event.target)) return;
      setMoreOpen(false);
    };
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [moreOpen]);

  const navigateMobile = workspace => {
    setMoreOpen(false);
    onNavigate(workspace);
  };

  return (
    <>
      <NavList
        className="workspace-nav workspace-nav--desktop"
        label="Primary workspaces"
        activeWorkspace={activeWorkspace}
        onNavigate={onNavigate}
      />
      <nav className="workspace-nav workspace-nav--mobile" aria-label="Mobile primary workspaces">
        {mobilePrimaryItems.map(item => <NavItem key={item.value} item={item} activeWorkspace={activeWorkspace} onNavigate={navigateMobile} />)}
        <div className="workspace-nav__more">
          {moreOpen && (
            <div ref={moreMenuRef} className="workspace-nav__more-menu" aria-label="More workspaces">
              {mobileMoreItems.map(item => <NavItem key={item.value} item={item} activeWorkspace={activeWorkspace} onNavigate={navigateMobile} />)}
            </div>
          )}
          <button ref={moreButtonRef} type="button" className="workspace-nav__item" aria-expanded={moreOpen} aria-haspopup="true" aria-current={moreIsActive ? 'page' : undefined} onClick={() => setMoreOpen(value => !value)}>
            <span className="workspace-nav__label workspace-nav__label--full">More</span>
            <span className="workspace-nav__label workspace-nav__label--compact">More</span>
          </button>
        </div>
      </nav>
    </>
  );
}
