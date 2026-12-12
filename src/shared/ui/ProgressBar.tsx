import { cn } from '@/shared/lib/cn';

export function ProgressBar({
  percent,
  label,
  valueText,
  className,
  height = 'normal',
}: {
  readonly percent: number | null;
  readonly label: string;
  readonly valueText?: string;
  readonly className?: string;
  readonly height?: 'thin' | 'normal';
}) {
  const clamped =
    percent === null || !Number.isFinite(percent)
      ? null
      : Math.max(0, Math.min(100, percent));

  return (
    <div
      className={cn('sv-progress-track', height === 'thin' ? 'h-1.5' : 'h-2.5', className)}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={clamped === null ? undefined : 100}
      aria-valuenow={clamped === null ? undefined : Math.round(clamped)}
      aria-valuetext={valueText ?? (clamped === null ? 'Indeterminate progress' : `${Math.round(clamped)}%`)}
    >
      {clamped === null ? (
        <div className="sv-progress-indeterminate" />
      ) : (
        <div className="sv-progress-fill" style={{ width: `${clamped}%` }} />
      )}
    </div>
  );
}
