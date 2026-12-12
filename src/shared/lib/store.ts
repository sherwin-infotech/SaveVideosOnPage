/** Minimal external store for `useSyncExternalStore` without extra dependencies. */
export class Store<T> {
  private state: T;
  private readonly listeners = new Set<() => void>();

  constructor(initialState: T) {
    this.state = initialState;
  }

  getSnapshot = (): T => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  protected update(next: T): void {
    if (Object.is(next, this.state)) return;
    this.state = next;
    for (const listener of this.listeners) listener();
  }
}
