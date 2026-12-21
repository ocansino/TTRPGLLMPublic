import { TitleStrip } from './ui/primitives';

export function WorkspaceGate({ active, children }) {
  return active ? children : null;
}

export function WorkspaceHeader({ label, title, description, actions }) {
  return (
    <header className="workspace-header">
      <TitleStrip>{label}</TitleStrip>
      <div className="workspace-header__body">
        <div>
          <h2 className="workspace-header__title">{title}</h2>
          <p className="workspace-header__description">{description}</p>
        </div>
        {actions && <div className="workspace-header__actions">{actions}</div>}
      </div>
    </header>
  );
}
