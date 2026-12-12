import {
  Activity,
  Database,
  ExternalLink,
  Gauge,
  Layers,
  Radio,
  ScanSearch,
  WifiOff,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@/shared/ui/Badge';
import { formatBytes } from '@/shared/lib/format';
import type { DownloaderState } from '../download-session-state';
import { storageLabel } from './phase-labels';

export function DetailsPanel({ state }: { readonly state: DownloaderState }) {
  const inspection = state.inspection;
  if (!inspection) return null;

  const storage = state.storage;
  const decision = state.decision;

  return (
    <aside className="flex min-w-0 flex-col gap-5">
      <section className="sv-panel p-5">
        <div className="mb-4 flex items-center gap-2">
          <ScanSearch className="h-4 w-4 text-brand" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-ink">Inspection</h2>
        </div>
        <dl className="space-y-3">
          <Row
            icon={<Database className="h-3.5 w-3.5" aria-hidden="true" />}
            label="Host"
            value={inspection.host}
            mono
          />
          <Row
            icon={<Layers className="h-3.5 w-3.5" aria-hidden="true" />}
            label="Type"
            value={inspection.mime.mimeType ?? 'Not declared'}
            mono
          />
          <Row
            label="Detected as"
            value={`${inspection.kind}${
              inspection.playlistFormat ? ` · ${inspection.playlistFormat.toUpperCase()}` : ''
            }`}
          />
          <Row
            label="Size"
            value={
              inspection.contentLength === null
                ? 'Not declared'
                : formatBytes(inspection.contentLength)
            }
          />
          <Row
            icon={<Radio className="h-3.5 w-3.5" aria-hidden="true" />}
            label="Range requests"
            value={
              inspection.rangeSupport === 'supported'
                ? 'Supported (resume available)'
                : inspection.rangeSupport === 'unsupported'
                  ? 'Not supported'
                  : 'Unknown'
            }
          />
          <Row
            icon={<Gauge className="h-3.5 w-3.5" aria-hidden="true" />}
            label="Inline preview"
            value={
              inspection.playback.supported
                ? `Available (${inspection.playback.confidence})`
                : 'Unavailable'
            }
          />
        </dl>

        <div className="mt-4 flex flex-wrap gap-1.5">
          <Badge variant={inspection.accessible ? 'success' : 'warning'} dot>
            {inspection.accessible ? 'Bytes readable (CORS)' : 'Bytes not readable'}
          </Badge>
          {inspection.responseStatus !== null ? (
            <Badge variant={inspection.responseStatus < 400 ? 'neutral' : 'danger'}>
              HTTP {inspection.responseStatus}
            </Badge>
          ) : null}
          {decision ? <Badge variant="brand">{decision.label}</Badge> : null}
        </div>

        {!inspection.accessible ? (
          <p className="mt-4 flex items-start gap-1.5 rounded-lg border border-warning/25 bg-warning/5 p-2.5 text-[11px] leading-relaxed text-muted">
            <WifiOff className="mt-px h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
            The server did not allow a cross-origin read. Preview can still work because
            playback is a different browser permission.
          </p>
        ) : null}
      </section>

      <section className="sv-panel p-5">
        <div className="mb-3 flex items-center gap-2">
          <Activity className="h-4 w-4 text-brand" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-ink">Pipeline</h2>
        </div>
        <dl className="space-y-3">
          <Row label="Processing" value={decision?.label ?? 'Not decided'} />
          <Row label="Storage" value={storageLabel(storage?.kind ?? state.prepared?.storageKind)} />
          {state.prepared ? (
            <Row
              label="Prepared file"
              value={`${formatBytes(state.prepared.size)} · ${state.prepared.mimeType}`}
            />
          ) : null}
        </dl>

        {storage?.notices.length ? (
          <ul className="mt-3 space-y-1.5">
            {storage.notices.map((notice) => (
              <li
                key={notice}
                className="rounded-lg border border-line bg-canvas/40 p-2 text-[11px] leading-relaxed text-muted"
              >
                {notice}
              </li>
            ))}
          </ul>
        ) : null}

        {state.notices.length ? (
          <ul className="mt-3 space-y-1.5">
            {state.notices.map((notice) => (
              <li
                key={notice}
                className="rounded-lg border border-line bg-canvas/40 p-2 text-[11px] leading-relaxed text-muted"
              >
                {notice}
              </li>
            ))}
          </ul>
        ) : null}

        {inspection.warnings.length ? (
          <div className="mt-3 rounded-lg border border-warning/25 bg-warning/5 p-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-warning">
              Warnings
            </p>
            <ul className="mt-1 space-y-1">
              {inspection.warnings.map((warning) => (
                <li key={warning} className="text-[11px] leading-relaxed text-muted">
                  {warning}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <a
          href={inspection.finalUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="mt-4 inline-flex items-center gap-1 text-[11px] font-medium text-brand hover:underline"
        >
          Open source in a new tab
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      </section>
    </aside>
  );
}

function Row({
  icon,
  label,
  value,
  mono = false,
}: {
  readonly icon?: ReactNode;
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="flex items-center gap-1.5 text-[11px] text-faint">
        {icon}
        {label}
      </dt>
      <dd
        className={`min-w-0 break-all text-right text-[11px] font-medium text-ink ${
          mono ? 'sv-mono' : ''
        }`}
      >
        {value}
      </dd>
    </div>
  );
}
