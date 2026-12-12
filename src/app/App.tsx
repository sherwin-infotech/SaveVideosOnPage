import { useEffect } from 'react';
import { ServicesProvider, useServices } from './context';
import { useHashRoute } from './use-hash-route';
import { AppHeader } from './components/AppHeader';
import { AppFooter } from './components/AppFooter';
import { Toaster } from './components/Toaster';
import { ErrorBoundary } from './ErrorBoundary';
import { DownloaderPage } from '@/features/downloader/DownloaderPage';
import { HistoryPage } from '@/features/history/HistoryPage';
import { SettingsPage } from '@/features/settings/SettingsPage';import type { AppServices } from './services-contract';

function Shell() {
  const route = useHashRoute();
  const { maintenance, notifications } = useServices();

  useEffect(() => {
    let cancelled = false;
    void maintenance
      .sweepExpired()
      .then((result) => {
        if (cancelled || result.deleted === 0) return;
        notifications.push({
          variant: 'info',
          title: 'Temporary storage cleaned',
          message: `${result.deleted} abandoned temporary ${
            result.deleted === 1 ? 'file was' : 'files were'
          } removed after the retention period.`,
        });
      })
      .catch(() => {
        // Cleanup is best-effort; a failure must not block the app.
      });
    return () => {
      cancelled = true;
    };
  }, [maintenance, notifications]);

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-panel focus:px-4 focus:py-2 focus:text-sm focus:text-ink"
      >
        Skip to content
      </a>
      <AppHeader route={route} />
      <main
        id="main-content"
        className="mx-auto w-full max-w-6xl flex-1 px-4 pb-16 pt-6 sm:px-6 sm:pt-8 lg:px-8"
      >
        {route === 'download' ? <DownloaderPage /> : null}
        {route === 'history' ? <HistoryPage /> : null}
        {route === 'settings' ? <SettingsPage /> : null}
      </main>
      <AppFooter />
      <Toaster />
    </div>
  );
}

export function App({ services }: { readonly services: AppServices }) {
  return (
    <ErrorBoundary>
      <ServicesProvider services={services}>
        <Shell />
      </ServicesProvider>
    </ErrorBoundary>
  );
}
