import type { ThemeAdapter } from './settings-store';

interface MediaQueryLike {
  readonly matches: boolean;
  addEventListener?: (type: 'change', listener: () => void) => void;
  removeEventListener?: (type: 'change', listener: () => void) => void;
  addListener?: (listener: () => void) => void;
  removeListener?: (listener: () => void) => void;
}

interface ThemeEnvironment {
  readonly document?: {
    readonly documentElement: {
      classList: { toggle(token: string, force?: boolean): boolean };
      style: { colorScheme: string };
    };
  };
  readonly matchMedia?: (query: string) => MediaQueryLike;
}

export function createBrowserThemeAdapter(
  environment: ThemeEnvironment = globalThis as unknown as ThemeEnvironment,
): ThemeAdapter {
  const getQuery = (): MediaQueryLike | null => {
    try {
      return environment.matchMedia?.('(prefers-color-scheme: dark)') ?? null;
    } catch {
      return null;
    }
  };

  return {
    apply(dark) {
      const root = environment.document?.documentElement;
      if (!root) return;
      root.classList.toggle('dark', dark);
      root.style.colorScheme = dark ? 'dark' : 'light';
    },
    prefersDark() {
      try {
        return getQuery()?.matches ?? false;
      } catch {
        return false;
      }
    },
    watch(callback) {
      const query = getQuery();
      if (!query) return () => {};
      if (typeof query.addEventListener === 'function') {
        query.addEventListener('change', callback);
        return () => query.removeEventListener?.('change', callback);
      }
      if (typeof query.addListener === 'function') {
        query.addListener(callback);
        return () => query.removeListener?.(callback);
      }
      return () => {};
    },
  };
}

/** Persisted theme bootstrap for tests and non-browser environments. */
export function createNoopThemeAdapter(): ThemeAdapter {
  return {
    apply() {},
    prefersDark() {
      return false;
    },
    watch() {
      return () => {};
    },
  };
}
