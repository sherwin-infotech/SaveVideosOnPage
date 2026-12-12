import type { ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';

export type BadgeVariant =
  | 'neutral'
  | 'brand'
  | 'info'
  | 'success'
  | 'warning'
  | 'danger';

const VARIANTS: Record<BadgeVariant, string> = {
  neutral: 'border-line bg-panel/60 text-muted',
  brand: 'border-brand/25 bg-brand/10 text-brand',
  info: 'border-accent/25 bg-accent/10 text-accent',
  success: 'border-success/30 bg-success/10 text-success',
  warning: 'border-warning/35 bg-warning/10 text-warning',
  danger: 'border-danger/30 bg-danger/10 text-danger',
};

const DOTS: Record<BadgeVariant, string> = {
  neutral: 'bg-faint',
  brand: 'bg-brand',
  info: 'bg-accent',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
};

export function Badge({
  variant = 'neutral',
  dot = false,
  className,
  children,
}: {
  readonly variant?: BadgeVariant;
  readonly dot?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium tracking-wide',
        VARIANTS[variant],
        className,
      )}
    >
      {dot ? (
        <span className={cn('h-1.5 w-1.5 rounded-full', DOTS[variant])} aria-hidden="true" />
      ) : null}
      {children}
    </span>
  );
}
