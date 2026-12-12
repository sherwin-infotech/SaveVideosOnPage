import type { StoragePreference } from '@/engines/storage/types';

export type ThemePreference = 'system' | 'dark' | 'light';

export interface AppSettings {
  readonly theme: ThemePreference;
  /** Start preparation automatically after inspection succeeds. */
  readonly autoPrepare: boolean;
  readonly storagePreference: StoragePreference;
  /** Persist completed download metadata (host, name, size). No URLs. */
  readonly recordHistory: boolean;
}

export const SETTINGS_STORAGE_KEY = 'savevideos.settings.v1';

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  autoPrepare: true,
  storagePreference: 'auto',
  recordHistory: true,
};

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ThemeAdapter {
  apply(dark: boolean): void;
  prefersDark(): boolean;
  watch(callback: () => void): () => void;
}

interface PersistedSettings {
  readonly version: 1;
  readonly settings: AppSettings;
}

export function normalizeSettings(value: unknown): AppSettings {
  if (!value || typeof value !== 'object') return DEFAULT_SETTINGS;
  const source =
    'settings' in value && typeof (value as { settings?: unknown }).settings === 'object'
      ? ((value as { settings: unknown }).settings as Record<string, unknown>)
      : (value as Record<string, unknown>);

  return {
    theme:
      source['theme'] === 'dark' || source['theme'] === 'light' || source['theme'] === 'system'
        ? source['theme']
        : DEFAULT_SETTINGS.theme,
    autoPrepare:
      typeof source['autoPrepare'] === 'boolean'
        ? source['autoPrepare']
        : DEFAULT_SETTINGS.autoPrepare,
    storagePreference:
      source['storagePreference'] === 'opfs' ||
      source['storagePreference'] === 'indexeddb' ||
      source['storagePreference'] === 'memory' ||
      source['storagePreference'] === 'auto'
        ? source['storagePreference']
        : DEFAULT_SETTINGS.storagePreference,
    recordHistory:
      typeof source['recordHistory'] === 'boolean'
        ? source['recordHistory']
        : DEFAULT_SETTINGS.recordHistory,
  };
}

export function resolveDarkTheme(theme: ThemePreference, prefersDark: boolean): boolean {
  if (theme === 'dark') return true;
  if (theme === 'light') return false;
  return prefersDark;
}

export class SettingsStore {
  private state: AppSettings;
  private readonly storage: StorageLike | null;
  private readonly theme: ThemeAdapter;
  private readonly listeners = new Set<() => void>();
  private unwatchTheme: (() => void) | null = null;

  constructor(options: {
    readonly storage: StorageLike | null;
    readonly theme: ThemeAdapter;
    readonly initial?: AppSettings;
  }) {
    this.storage = options.storage;
    this.theme = options.theme;

    if (options.initial) {
      this.state = options.initial;
    } else {
      this.state = this.readPersisted();
    }

    this.applyTheme();
    this.unwatchTheme = this.theme.watch(() => {
      if (this.state.theme === 'system') this.applyTheme();
    });
  }

  getSnapshot = (): AppSettings => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  update(patch: Partial<AppSettings>): void {
    const next = normalizeSettings({ settings: { ...this.state, ...patch } });
    if (settingsEqual(next, this.state)) return;
    this.state = next;
    this.persist();
    this.applyTheme();
    for (const listener of this.listeners) listener();
  }

  dispose(): void {
    this.unwatchTheme?.();
    this.unwatchTheme = null;
  }

  get isPersistent(): boolean {
    return this.storage !== null;
  }

  private readPersisted(): AppSettings {
    if (!this.storage) return DEFAULT_SETTINGS;
    try {
      const raw = this.storage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) return DEFAULT_SETTINGS;
      const parsed: unknown = JSON.parse(raw);
      return normalizeSettings(parsed);
    } catch {
      return DEFAULT_SETTINGS;
    }
  }

  private persist(): void {
    if (!this.storage) return;
    try {
      const payload: PersistedSettings = { version: 1, settings: this.state };
      this.storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Private mode or quota exhaustion: settings remain in memory.
    }
  }

  private applyTheme(): void {
    this.theme.apply(resolveDarkTheme(this.state.theme, this.theme.prefersDark()));
  }
}

function settingsEqual(a: AppSettings, b: AppSettings): boolean {
  return (
    a.theme === b.theme &&
    a.autoPrepare === b.autoPrepare &&
    a.storagePreference === b.storagePreference &&
    a.recordHistory === b.recordHistory
  );
}
