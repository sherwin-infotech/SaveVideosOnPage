import {
  AlertTriangle,
  CheckCircle2,
  CircleSlash,
  Download,
  HardDrive,
  Loader2,
  RotateCcw,
  Save,
  ShieldAlert,
  X,
  Zap,
} from 'lucide-react';
import { Badge } from '@/shared/ui/Badge';
import { Button, IconButton } from '@/shared/ui/Button';
import { ProgressBar } from '@/shared/ui/ProgressBar';
import { formatBytes, formatPercent, formatRate } from '@/shared/lib/format';
import {
  canCancel,
  canDownload,
  canPrepare,
  type DownloaderState,
} from '../download-session-state';
import { phasePresentation, storageLabel } from './phase-labels';

export function StatusCard({
  state,
  showPrepare = true,
  onPrepare,
  onDownload,
  onCancel,
  onReset,
  onDismissError,
}: {
  readonly state: DownloaderState;
  readonly showPrepare?: boolean;
  readonly onPrepare: () => void;
  readonly onDownload: () => void;
  readonly onCancel: () => void;
  readonly onReset: () => void;
  readonly onDismissError: () => void;
}) {
  const presentation = phasePresentation(state.phase);
  const progress = state.progress;
  const preparation = state.phase === 'buffering' || state.phase === 'preparing';
  const delivery = state.delivery;

  return (
    <section className="sv-panel p-5 sm:p-6" aria-labelledby="status-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <StatusIcon phase={state.phase} />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="status-heading" className="text-[15px] font-semibold text-ink">
                {presentation.label}
              </h2>
              <Badge variant={presentation.variant} dot>
                {state.phase}
              </Badge>
            </div>
            <p className="mt-1 max-w-lg text-xs leading-relaxed text-muted">
              {phaseDescription(state)}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {showPrepare && canPrepare(state) ? (
            <Button
              variant="primary"
              size="sm"
              icon={<Zap className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={onPrepare}
            >
              Prepare
            </Button>
          ) : null}
          {canDownload(state) ? (
            <Button
              variant="primary"
              size="sm"
              icon={
                state.prepared?.storageKind === 'opfs' ? (
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                )
              }
              onClick={onDownload}
            >
              Download
            </Button>
          ) : null}
          {canCancel(state) ? (
            <Button variant="secondary" size="sm" onClick={onCancel}>
              Cancel
            </Button>
          ) : null}
        </div>
      </div>

      {state.phase === 'inspecting' ? (
        <div className="mt-5">
          <ProgressBar percent={null} label="Inspecting source" />
        </div>
      ) : null}

      {preparation ? (
        <div className="mt-5 space-y-2.5">
          <div className="flex items-baseline justify-between gap-3">
            <p className="sv-mono text-xs text-muted">
              {formatBytes(progress.receivedBytes)}
              {progress.totalBytes !== null ? ` of ${formatBytes(progress.totalBytes)}` : ''}
            </p>
            <p className="text-xs font-medium text-ink">
              {progress.percent === null ? 'Size unknown' : formatPercent(progress.percent)}
            </p>
          </div>
          <ProgressBar
            percent={state.phase === 'preparing' ? null : progress.percent}
            label="Buffering media into private storage"
            valueText={
              state.phase === 'preparing'
                ? 'Finalizing storage'
                : progress.percent === null
                  ? `${formatBytes(progress.receivedBytes)} received`
                  : `${formatPercent(progress.percent)} buffered`
            }
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-faint">
            <span>
              {state.phase === 'preparing'
                ? 'Closing the file and checking its size…'
                : [
                    progress.rateBytesPerSecond
                      ? formatRate(progress.rateBytesPerSecond)
                      : 'Measuring…',
                    progress.resumedFromBytes > 0
                      ? `resumed at ${formatBytes(progress.resumedFromBytes)}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
            </span>
            <span>{storageLabel(state.storage?.kind)}</span>
          </div>
        </div>
      ) : null}

      {state.phase === 'downloading' && delivery ? (
        <div className="mt-5 space-y-2.5">
          <div className="flex items-baseline justify-between gap-3">
            <p className="sv-mono text-xs text-muted">
              {formatBytes(delivery.savedBytes)} of {formatBytes(delivery.totalBytes)}
            </p>
            <p className="text-xs font-medium text-ink">
              {formatPercent(
                delivery.totalBytes > 0
                  ? (delivery.savedBytes / delivery.totalBytes) * 100
                  : null,
              )}
            </p>
          </div>
          <ProgressBar
            percent={
              delivery.totalBytes > 0
                ? (delivery.savedBytes / delivery.totalBytes) * 100
                : null
            }
            label="Saving the prepared file to your device"
          />
          <p className="text-[11px] text-faint">
            The file is complete; this step copies it to the location you chose.
          </p>
        </div>
      ) : null}

      {state.phase === 'ready' && state.prepared ? (
        <div className="mt-5 grid gap-2 rounded-xl border border-success/25 bg-success/5 p-4 sm:grid-cols-3">
          <Fact label="File" value={state.prepared.fileName} />
          <Fact label="Size" value={formatBytes(state.prepared.size)} />
          <Fact label="Storage" value={storageLabel(state.prepared.storageKind)} />
        </div>
      ) : null}

      {state.phase === 'completed' && state.prepared ? (
        <div className="mt-5 rounded-xl border border-success/25 bg-success/5 p-4">
          <p className="text-sm font-medium text-ink">
            {state.deliveryMethod === 'file-system-access'
              ? 'Saved to your chosen location'
              : 'Handed to the browser download manager'}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            {state.prepared.fileName} · {formatBytes(state.prepared.size)}. The
            temporary copy was removed after handoff.
          </p>
        </div>
      ) : null}

      {state.phase === 'cancelled' ? (
        <div className="mt-5 rounded-xl border border-warning/30 bg-warning/5 p-4">
          <p className="text-xs leading-relaxed text-muted">
            Temporary data for this operation was deleted. Nothing partial was kept.
          </p>
        </div>
      ) : null}

      {state.decision?.mode === 'unsupported' ? (
        <div className="mt-5 rounded-xl border border-danger/25 bg-danger/5 p-4">
          <p className="flex items-start gap-2 text-xs leading-relaxed text-muted">
            <ShieldAlert className="mt-px h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
            {state.decision.reason}
          </p>
        </div>
      ) : null}

      {state.decision?.mode === 'preview-only' ? (
        <div className="mt-5 rounded-xl border border-warning/30 bg-warning/5 p-4">
          <p className="flex items-start gap-2 text-xs leading-relaxed text-muted">
            <AlertTriangle className="mt-px h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            {state.decision.reason} Preview works because playback does not need to read
            the bytes; preparation does.
          </p>
        </div>
      ) : null}

      {state.error && (state.phase === 'failed' || state.phase === 'unsupported') ? (
        <div className="relative mt-5 rounded-xl border border-danger/30 bg-danger/5 p-4">
          <IconButton
            label="Dismiss error"
            onClick={onDismissError}
            className="absolute right-1.5 top-1.5"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </IconButton>
          <p className="pr-8 text-sm font-medium text-ink">{state.error.title}</p>
          <p className="mt-1 pr-8 text-xs leading-relaxed text-muted">
            {state.error.message}
          </p>
          {state.error.hint ? (
            <p className="mt-2 text-[11px] leading-relaxed text-faint">{state.error.hint}</p>
          ) : null}
          {state.error.retryable ? (
            <p className="mt-2 flex items-center gap-1 text-[11px] text-muted">
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              This failure may be temporary. Use Prepare or Download to try again.
            </p>
          ) : null}
        </div>
      ) : null}

      {state.phase !== 'idle' && !canCancel(state) ? (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-4">
          <p className="text-[11px] text-faint">
            Starting another link replaces this workspace.
          </p>
          <Button
            variant="ghost"
            size="sm"
            icon={<RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={onReset}
          >
            Clear workspace
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function StatusIcon({ phase }: { readonly phase: DownloaderState['phase'] }) {
  const base = 'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border';
  if (phase === 'completed' || phase === 'ready') {
    return (
      <span className={`${base} border-success/30 bg-success/10 text-success`}>
        <CheckCircle2 className="h-4.5 w-4.5" aria-hidden="true" />
      </span>
    );
  }
  if (phase === 'failed' || phase === 'unsupported') {
    return (
      <span className={`${base} border-danger/30 bg-danger/10 text-danger`}>
        <CircleSlash className="h-4.5 w-4.5" aria-hidden="true" />
      </span>
    );
  }
  if (phase === 'cancelled') {
    return (
      <span className={`${base} border-warning/30 bg-warning/10 text-warning`}>
        <AlertTriangle className="h-4.5 w-4.5" aria-hidden="true" />
      </span>
    );
  }
  if (phase === 'inspecting' || phase === 'buffering' || phase === 'preparing' || phase === 'downloading') {
    return (
      <span className={`${base} border-brand/30 bg-brand/10 text-brand`}>
        <Loader2 className="h-4.5 w-4.5 animate-spin" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span className={`${base} border-line bg-panel/70 text-muted`}>
      <HardDrive className="h-4.5 w-4.5" aria-hidden="true" />
    </span>
  );
}

function Fact({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
        {label}
      </p>
      <p className="mt-0.5 truncate text-xs font-medium text-ink" title={value}>
        {value}
      </p>
    </div>
  );
}

function phaseDescription(state: DownloaderState): string {
  const presentation = phasePresentation(state.phase);
  if (state.phase === 'preview-ready' && state.decision?.mode === 'direct') {
    return state.decision.canPrepare
      ? 'The source is readable. Prepare the complete file before downloading.'
      : presentation.description;
  }
  if (state.phase === 'buffering') {
    return 'Streaming bytes into private browser storage. Progress below reflects bytes actually written.';
  }
  if (state.phase === 'preparing') {
    return 'The stream finished. Closing storage and verifying the file size before it becomes downloadable.';
  }
  return presentation.description;
}
