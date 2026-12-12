import type { ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';

export function Panel({
  children,
  className,
  as: Tag = 'section',
}: {
  readonly children: ReactNode;
  readonly className?: string;
  readonly as?: 'section' | 'div' | 'article' | 'aside';
}) {
  return <Tag className={cn('sv-panel p-5 sm:p-6', className)}>{children}</Tag>;
}

export function PanelHeading({
  eyebrow,
  title,
  description,
  action,
  icon,
}: {
  readonly eyebrow?: string;
  readonly title: string;
  readonly description?: string;
  readonly action?: ReactNode;
  readonly icon?: ReactNode;
}) {
  return (
    <div className="mb-4 flex items-start justify-between gap-4">
      <div className="flex min-w-0 items-start gap-3">
        {icon ? (
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-panel/70 text-brand">
            {icon}
          </div>
        ) : null}
        <div className="min-w-0">
          {eyebrow ? (
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-faint">
              {eyebrow}
            </p>
          ) : null}
          <h2 className="truncate text-[15px] font-semibold tracking-tight text-ink">
            {title}
          </h2>
          {description ? (
            <p className="mt-0.5 text-xs leading-relaxed text-muted">{description}</p>
          ) : null}
        </div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}
