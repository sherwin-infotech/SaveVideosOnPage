import {
  createContext,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { AppServices } from './services-contract';
import type { DownloaderState } from '@/features/downloader/download-session-state';
import type { AppSettings } from '@/features/settings/settings-store';
import type { Notification } from '@/features/notifications/notification-store';

const ServicesContext = createContext<AppServices | null>(null);

export function ServicesProvider({
  services,
  children,
}: {
  services: AppServices;
  children: ReactNode;
}) {
  return (
    <ServicesContext.Provider value={services}>{children}</ServicesContext.Provider>
  );
}

export function useServices(): AppServices {
  const services = useContext(ServicesContext);
  if (!services) {
    throw new Error('useServices must be used inside <ServicesProvider>.');
  }
  return services;
}

export function useSessionState(): DownloaderState {
  const { session } = useServices();
  return useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getSnapshot,
  );
}

export function useSettingsState(): AppSettings {
  const { settings } = useServices();
  return useSyncExternalStore(
    settings.subscribe,
    settings.getSnapshot,
    settings.getSnapshot,
  );
}

export function useNotifications(): readonly Notification[] {
  const { notifications } = useServices();
  return useSyncExternalStore(
    notifications.subscribe,
    notifications.getSnapshot,
    notifications.getSnapshot,
  );
}
