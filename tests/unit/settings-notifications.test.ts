import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  SettingsStore,
  normalizeSettings,
  resolveDarkTheme,
  type ThemeAdapter,
} from '@/features/settings/settings-store';
import { NotificationStore } from '@/features/notifications/notification-store';
import type { TimerApi } from '@/engines/playback/blob-url-registry';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    storage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    },
  };
}

function fakeTheme() {
  let dark = false;
  let callback: (() => void) | null = null;
  const adapter: ThemeAdapter = {
    apply(next) {
      dark = next;
    },
    prefersDark: () => false,
    watch(next) {
      callback = next;
      return () => {
        callback = null;
      };
    },
  };
  return {
    adapter,
    isDark: () => dark,
    emit: () => callback?.(),
  };
}

describe('settings', () => {
  it('normalizes unknown persisted values to safe defaults', () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ theme: 'neon', autoPrepare: 'yes' })).toEqual(
      DEFAULT_SETTINGS,
    );
    expect(
      normalizeSettings({
        version: 1,
        settings: {
          theme: 'dark',
          autoPrepare: false,
          storagePreference: 'opfs',
          recordHistory: false,
        },
      }),
    ).toEqual({
      theme: 'dark',
      autoPrepare: false,
      storagePreference: 'opfs',
      recordHistory: false,
    });
  });

  it('resolves the effective theme', () => {
    expect(resolveDarkTheme('dark', false)).toBe(true);
    expect(resolveDarkTheme('light', true)).toBe(false);
    expect(resolveDarkTheme('system', true)).toBe(true);
    expect(resolveDarkTheme('system', false)).toBe(false);
  });

  it('persists changes under a versioned key and applies the theme', () => {
    const { storage, values } = memoryStorage();
    const theme = fakeTheme();
    const store = new SettingsStore({ storage, theme: theme.adapter });

    store.update({ theme: 'dark', autoPrepare: false });
    expect(theme.isDark()).toBe(true);
    expect(values.has(SETTINGS_STORAGE_KEY)).toBe(true);
    const persisted = JSON.parse(values.get(SETTINGS_STORAGE_KEY) ?? '{}') as {
      version: number;
      settings: { theme: string };
    };
    expect(persisted.version).toBe(1);
    expect(persisted.settings.theme).toBe('dark');

    store.update({ theme: 'light' });
    expect(theme.isDark()).toBe(false);
    store.dispose();
  });

  it('notifies subscribers only for real changes', () => {
    const { storage } = memoryStorage();
    const theme = fakeTheme();
    const store = new SettingsStore({ storage, theme: theme.adapter });
    const listener = vi.fn();
    store.subscribe(listener);

    store.update({ autoPrepare: true });
    expect(listener).not.toHaveBeenCalled();
    store.update({ autoPrepare: false });
    expect(listener).toHaveBeenCalledTimes(1);
    store.dispose();
  });

  it('survives corrupt storage and unavailable localStorage', () => {
    const { storage, values } = memoryStorage();
    values.set(SETTINGS_STORAGE_KEY, '{not json');
    const theme = fakeTheme();
    expect(new SettingsStore({ storage, theme: theme.adapter }).getSnapshot()).toEqual(
      DEFAULT_SETTINGS,
    );
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    const store = new SettingsStore({ storage: broken, theme: theme.adapter });
    expect(() => store.update({ theme: 'dark' })).not.toThrow();
    expect(store.getSnapshot().theme).toBe('dark');
    expect(store.isPersistent).toBe(true);
  });

  it('re-applies the system theme when the preference is system', () => {
    const { storage } = memoryStorage();
    const theme = fakeTheme();
    const store = new SettingsStore({ storage, theme: theme.adapter });
    theme.emit();
    expect(theme.isDark()).toBe(false);
    store.update({ theme: 'dark' });
    theme.emit();
    expect(theme.isDark()).toBe(true);
    store.dispose();
  });
});

describe('NotificationStore', () => {
  function createStore() {
    const callbacks = new Map<number, () => void>();
    let next = 0;
    const timers: TimerApi = {
      schedule(callback) {
        const id = (next += 1);
        callbacks.set(id, callback);
        return () => callbacks.delete(id);
      },
    };
    const store = new NotificationStore({
      scheduler: timers,
      clock: () => 100,
      maxVisible: 2,
    });
    return { store, callbacks };
  }

  it('pushes notifications, auto-dismisses and respects the limit', () => {
    const { store, callbacks } = createStore();
    const listener = vi.fn();
    store.subscribe(listener);

    const first = store.push({ variant: 'info', title: 'One' });
    store.push({ variant: 'success', title: 'Two' });
    store.push({ variant: 'error', title: 'Three' });

    expect(store.getSnapshot()).toHaveLength(2);
    expect(store.getSnapshot()[0]?.title).toBe('Three');
    expect(listener).toHaveBeenCalledTimes(3);

    const callback = [...callbacks.values()].at(-1);
    callback?.();
    expect(store.getSnapshot().length).toBeLessThan(2);
    expect(first.createdAt).toBe(100);
    store.dispose();
  });

  it('dismisses by id and clears timers', () => {
    const { store } = createStore();
    const item = store.push({ variant: 'warning', title: 'Warn', durationMs: 5_000 });
    store.dismiss(item.id);
    expect(store.getSnapshot()).toHaveLength(0);
    store.dismiss('missing');
    store.push({ variant: 'info', title: 'Stays', durationMs: 0 });
    store.clear();
    expect(store.getSnapshot()).toHaveLength(0);
  });

  it('combines messages for error notifications', () => {
    const { store } = createStore();
    store.notifyError('Title', 'Message', 'Hint');
    expect(store.getSnapshot()[0]?.message).toBe('Message Hint');

    store.clear();
    store.notifyError('Title', undefined, 'Only hint');
    expect(store.getSnapshot()[0]?.message).toBe('Only hint');
  });
});
