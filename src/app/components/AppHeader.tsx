import {
  Download,
  History,
  Moon,
  Settings as SettingsIcon,
  Sun,
  Monitor,
  Film,
  ShieldCheck,
} from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { useServices, useSettingsState } from '@/app/context';
import { navigate, routeHref, type Route } from '@/app/use-hash-route';
import type { ThemePreference } from '@/features/settings/settings-store';
import { Badge } from '@/shared/ui/Badge';

const NAV: ReadonlyArray<{
  readonly route: Route;
  readonly label: string;
  readonly icon: typeof Download;
}> = [
  { route: 'download', label: 'Download', icon: Download },
  { route: 'history', label: 'History', icon: History },
  { route: 'settings', label: 'Settings', icon: SettingsIcon },
];

const THEME_ORDER: readonly ThemePreference[] = ['system', 'dark', 'light'];

function nextTheme(current: ThemePreference): ThemePreference {
  const index = THEME_ORDER.indexOf(current);
  return THEME_ORDER[(index + 1) % THEME_ORDER.length] ?? 'system';
}

export function AppHeader({ route }: { readonly route: Route }) {
  const { settings, capabilities } = useServices();
  const current = useSettingsState();

  const themeLabel =
    current.theme === 'system'
      ? 'Theme: follow system'
      : current.theme === 'dark'
        ? 'Theme: dark'
        : 'Theme: light';

  return (
    <header className="sticky top-0 z-30 border-b border-line/70 bg-canvas/75 backdrop-blur-xl">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 px-4 py-3 sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:px-8">
        <div className="flex items-center justify-between gap-3">
          <a
            href={routeHref('download')}
            className="group flex items-center gap-2.5 rounded-lg"
            aria-label="SaveVideos home"
          >
            <span className="sv-brand-gradient flex h-9 w-9 items-center justify-center rounded-xl text-white shadow-lg shadow-indigo-500/25">
              <Film className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <span className="leading-tight">
              <span className="block text-[15px] font-semibold tracking-tight text-ink">
                SaveVideos
              </span>
              <span className="block text-[10px] font-medium uppercase tracking-[0.18em] text-faint">
                Browser-first downloader
              </span>
            </span>
          </a>

          <div className="flex items-center gap-2 lg:hidden">
            <button
              type="button"
              onClick={() => settings.update({ theme: nextTheme(current.theme) })}
              aria-label={themeLabel}
              title={themeLabel}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-panel/70 text-muted transition hover:text-ink"
            >
              {current.theme === 'system' ? (
                <Monitor className="h-4 w-4" aria-hidden="true" />
              ) : current.theme === 'dark' ? (
                <Moon className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Sun className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <nav aria-label="Primary" className="min-w-0 flex-1">
            <ul className="flex gap-1 rounded-xl border border-line bg-panel/55 p-1">
              {NAV.map(({ route: itemRoute, label, icon: Icon }) => {
                const active = route === itemRoute;
                return (
                  <li key={itemRoute} className="flex-1">
                    <a
                      href={routeHref(itemRoute)}
                      aria-current={active ? 'page' : undefined}
                      onClick={(event) => {
                        event.preventDefault();
                        navigate(itemRoute);
                      }}
                      className={cn(
                        'flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition',
                        active
                          ? 'bg-brand/15 text-brand shadow-sm'
                          : 'text-muted hover:text-ink',
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{label}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>

          <div className="hidden items-center gap-2 lg:flex">
            <Badge variant={capabilities.secureContext ? 'success' : 'warning'} dot>
              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
              {capabilities.secureContext ? 'Secure context' : 'Not secure'}
            </Badge>
            <button
              type="button"
              onClick={() => settings.update({ theme: nextTheme(current.theme) })}
              aria-label={themeLabel}
              title={themeLabel}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-panel/70 text-muted transition hover:text-ink"
            >
              {current.theme === 'system' ? (
                <Monitor className="h-4 w-4" aria-hidden="true" />
              ) : current.theme === 'dark' ? (
                <Moon className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Sun className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
