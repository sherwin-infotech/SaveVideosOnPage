import type { TimerApi } from '@/engines/playback/blob-url-registry';
import { browserTimers } from '@/engines/playback/blob-url-registry';
import { createId } from '@/shared/lib/id';

export type NotificationVariant = 'info' | 'success' | 'warning' | 'error';

export interface Notification {
  readonly id: string;
  readonly variant: NotificationVariant;
  readonly title: string;
  readonly message?: string;
  readonly createdAt: number;
}

export interface NotificationInput {
  readonly variant: NotificationVariant;
  readonly title: string;
  readonly message?: string;
  readonly durationMs?: number;
}

const DEFAULT_DURATIONS: Record<NotificationVariant, number> = {
  info: 6_000,
  success: 6_000,
  warning: 9_000,
  error: 12_000,
};

/** Toast store with deterministic scheduling for tests and guaranteed cleanup. */
export class NotificationStore {
  private items: Notification[] = [];
  private readonly timers = new Map<string, () => void>();
  private readonly listeners = new Set<() => void>();
  private readonly scheduler: TimerApi;
  private readonly clock: () => number;
  private readonly maxVisible: number;

  constructor(options: {
    readonly scheduler?: TimerApi;
    readonly clock?: () => number;
    readonly maxVisible?: number;
  } = {}) {
    this.scheduler = options.scheduler ?? browserTimers;
    this.clock = options.clock ?? (() => Date.now());
    this.maxVisible = options.maxVisible ?? 4;
  }

  getSnapshot = (): readonly Notification[] => this.items;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  push(input: NotificationInput): Notification {
    const notification: Notification = {
      id: createId('toast'),
      variant: input.variant,
      title: input.title,
      ...(input.message ? { message: input.message } : {}),
      createdAt: this.clock(),
    };

    this.items = [notification, ...this.items].slice(0, this.maxVisible);
    this.emit();

    const duration = input.durationMs ?? DEFAULT_DURATIONS[input.variant];
    if (duration > 0) {
      const cancel = this.scheduler.schedule(() => {
        this.timers.delete(notification.id);
        this.dismiss(notification.id);
      }, duration);
      this.timers.set(notification.id, cancel);
    }

    return notification;
  }

  dismiss(id: string): void {
    const cancel = this.timers.get(id);
    if (cancel) {
      cancel();
      this.timers.delete(id);
    }
    const next = this.items.filter((item) => item.id !== id);
    if (next.length === this.items.length) return;
    this.items = next;
    this.emit();
  }

  clear(): void {
    for (const cancel of this.timers.values()) cancel();
    this.timers.clear();
    if (this.items.length === 0) return;
    this.items = [];
    this.emit();
  }

  notifyError(title: string, message: string | undefined, hint?: string): void {
    this.push({
      variant: 'error',
      title,
      ...(message ? { message } : {}),
      ...(hint ? { message: message ? `${message} ${hint}` : hint } : {}),
    });
  }

  dispose(): void {
    this.clear();
    this.listeners.clear();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}
