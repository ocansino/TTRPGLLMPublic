export default function AppShell({ navigation, toast, workspace, children }) {
  return (
    <div className="story-app">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <div className="story-app__atmosphere" aria-hidden="true" />
      <div className="story-app__texture" aria-hidden="true" />
      {toast && <aside className="app-toast-stack" aria-label="Session updates">{toast}</aside>}
      {navigation}
      <main id="main-content" tabIndex="-1" className="story-shell-main" data-workspace={workspace}>{children}</main>
    </div>
  );
}
