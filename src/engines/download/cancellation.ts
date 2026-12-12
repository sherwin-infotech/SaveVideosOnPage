/**
 * Cancellation boundary for one download session.
 *
 * The UI owns a manager per operation; the orchestrator only sees its signal,
 * so cancellation cannot be confused with a network abort or a timeout.
 */
export class CancellationManager {
  private readonly controller = new AbortController();

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  get cancelled(): boolean {
    return this.controller.signal.aborted;
  }

  cancel(reason = 'The operation was cancelled.'): void {
    if (this.controller.signal.aborted) return;
    this.controller.abort(new DOMException(reason, 'AbortError'));
  }
}
