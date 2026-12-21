export default function SceneNavigation({ sceneIndex, sceneCount, onPrevious, onNext }) {
  if (!sceneCount || sceneCount <= 1) return null;

  return (
    <nav className="scene-navigation" aria-label="Chronicle scenes">
      <button type="button" disabled={sceneIndex <= 1} onClick={onPrevious} className="ui-button ui-button--ghost ui-button--compact">
        ← Previous
      </button>
      <div>Scene {sceneIndex} of {sceneCount}</div>
      <button type="button" disabled={sceneIndex >= sceneCount} onClick={onNext} className="ui-button ui-button--ghost ui-button--compact">
        Next →
      </button>
    </nav>
  );
}
