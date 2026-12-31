import { Component, lazy, Suspense } from 'react';
import type { ReactNode } from 'react';

// Keep the address field and menu synchronous. These less frequent panels
// load on demand, inside the already mounted settings page or dialog.
export const Settings = lazy(() => import('./Settings'));
export const Workspaces = lazy(() => import('./Workspaces'));
export const Downloads = lazy(() => import('./Downloads'));
export const LibraryPanel = lazy(() => import('./LibraryPanel'));

export class PanelBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed)
      return (
        <p role="alert" className="error">
          This panel could not open. Restart Drift and try again.
        </p>
      );
    return (
      <Suspense fallback={<p role="status">Loading…</p>}>
        {this.props.children}
      </Suspense>
    );
  }
}
