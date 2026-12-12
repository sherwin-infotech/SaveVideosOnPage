import { useEffect, useState } from 'react';

export type Route = 'download' | 'history' | 'settings';

const ROUTES: readonly Route[] = ['download', 'history', 'settings'];

export function parseRoute(hash: string): Route {
  const normalized = hash.replace(/^#\/?/, '').split('?')[0]?.toLowerCase() ?? '';
  if (normalized === 'history' || normalized === 'settings') return normalized;
  return 'download';
}

export function routeHref(route: Route): string {
  return `#/${route}`;
}

export function useHashRoute(): Route {
  const [route, setRoute] = useState<Route>(() =>
    typeof window === 'undefined' ? 'download' : parseRoute(window.location.hash),
  );

  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  return route;
}

export function navigate(route: Route): void {
  if (typeof window === 'undefined') return;
  const hash = routeHref(route);
  if (window.location.hash === hash) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return;
  }
  window.location.hash = hash;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export { ROUTES };
