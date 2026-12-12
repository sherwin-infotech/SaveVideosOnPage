/**
 * Object URL registry.
 *
 * Blob URLs pin their Blob in memory until revoked. This registry gives every
 * URL one owner, supports delayed revocation (so a download click has time to
 * start) and guarantees `revokeAll` on teardown.
 */

export interface ObjectUrlApi {
  createObjectURL(blob: Blob): string;
  revokeObjectURL(url: string): void;
}

export interface TimerApi {
  schedule(callback: () => void, delayMs: number): () => void;
}

export const browserTimers: TimerApi = {
  schedule(callback, delayMs) {
    const handle = setTimeout(callback, delayMs);
    return () => clearTimeout(handle);
  },
};

interface Entry {
  readonly cancel: (() => void) | null;
  readonly blob: Blob;
}

export class BlobUrlRegistry {
  private readonly urlApi: ObjectUrlApi;
  private readonly timers: TimerApi;
  private readonly revokeDelayMs: number;
  private readonly entries = new Map<string, Entry>();
  private disposed = false;

  constructor(options: {
    readonly urlApi: ObjectUrlApi;
    readonly timers?: TimerApi;
    readonly revokeDelayMs?: number;
  }) {
    this.urlApi = options.urlApi;
    this.timers = options.timers ?? browserTimers;
    this.revokeDelayMs = options.revokeDelayMs ?? 1_500;
  }

  create(blob: Blob): string {
    if (this.disposed) {
      throw new Error('BlobUrlRegistry has been disposed.');
    }
    const url = this.urlApi.createObjectURL(blob);
    this.entries.set(url, { cancel: null, blob });
    return url;
  }

  /** Schedules revocation; downloads keep working while the browser consumes the URL. */
  revoke(url: string): void {
    const entry = this.entries.get(url);
    if (!entry) return;
    if (entry.cancel) entry.cancel();

    if (this.revokeDelayMs <= 0) {
      this.revokeNow(url);
      return;
    }

    const cancel = this.timers.schedule(() => {
      this.revokeNow(url);
    }, this.revokeDelayMs);
    this.entries.set(url, { cancel, blob: entry.blob });
  }

  revokeImmediately(url: string): void {
    this.revokeNow(url);
  }

  revokeAll(): void {
    for (const [url] of this.entries) {
      this.revokeNow(url);
    }
  }

  /** Test/telemetry helper; never needed by UI code. */
  get activeCount(): number {
    return this.entries.size;
  }

  dispose(): void {
    this.revokeAll();
    this.disposed = true;
  }

  private revokeNow(url: string): void {
    const entry = this.entries.get(url);
    if (!entry) return;
    if (entry.cancel) entry.cancel();
    this.entries.delete(url);
    this.urlApi.revokeObjectURL(url);
  }
}
