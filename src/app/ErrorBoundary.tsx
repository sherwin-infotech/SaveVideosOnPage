import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/shared/ui/Button';

interface Props {
  readonly children: ReactNode;
}

interface State {
  readonly error: Error | null;
}

/**
 * Last-resort UI boundary. Engine failures are already converted to typed
 * errors; this catches render bugs without hiding them.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // Console is the only diagnostic channel available without a backend.
    console.error('SaveVideos UI error', error, info.componentStack);
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;

    return (
      <div className="flex min-h-[60vh] items-center justify-center p-6">
        <div className="sv-panel max-w-lg p-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-danger/10 text-danger">
            <AlertTriangle className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-semibold text-ink">The interface hit an error</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Media work is local to this tab. Reloading clears the broken view and
            leaves no data on any server.
          </p>
          <pre className="sv-mono mt-4 max-h-32 overflow-auto rounded-xl border border-line bg-panel/60 p-3 text-left text-xs text-muted">
            {this.state.error.message}
          </pre>
          <Button
            className="mt-5"
            variant="primary"
            onClick={() => window.location.reload()}
          >
            Reload SaveVideos
          </Button>
        </div>
      </div>
    );
  }
}
