import { AlertTriangle, CheckCircle2, Info, X, TriangleAlert } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { useNotifications, useServices } from '@/app/context';
import type { NotificationVariant } from '@/features/notifications/notification-store';

const ICONS: Record<NotificationVariant, typeof Info> = {
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  error: TriangleAlert,
};

const TONES: Record<NotificationVariant, string> = {
  info: 'border-accent/30 text-accent',
  success: 'border-success/30 text-success',
  warning: 'border-warning/35 text-warning',
  error: 'border-danger/35 text-danger',
};

export function Toaster() {
  const items = useNotifications();
  const { notifications } = useServices();

  if (items.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed bottom-4 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 flex-col gap-2 sm:bottom-6"
      aria-live="polite"
      aria-atomic="false"
    >
      {items.map((item) => {
        const Icon = ICONS[item.variant];
        return (
          <div
            key={item.id}
            role={item.variant === 'error' ? 'alert' : 'status'}
            className={cn(
              'sv-rise-in pointer-events-auto flex items-start gap-3 rounded-xl border bg-panel/95 p-3.5 shadow-xl backdrop-blur-xl',
              TONES[item.variant],
            )}
          >
            <Icon className="mt-0.5 h-4.5 w-4.5 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold text-ink">{item.title}</p>
              {item.message ? (
                <p className="mt-0.5 text-xs leading-relaxed text-muted">{item.message}</p>
              ) : null}
            </div>
            <button
              type="button"
              aria-label="Dismiss notification"
              onClick={() => notifications.dismiss(item.id)}
              className="-m-1 rounded-md p-1 text-faint transition hover:text-ink"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
