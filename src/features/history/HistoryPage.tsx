import { useCallback, useEffect, useState } from 'react';
import {
  Download,
  HardDrive,
  History,
  Loader2,
  MonitorDown,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useServices } from '@/app/context';
import type { HistoryEntry } from './history-service';
import { formatBytes, formatDateTime } from '@/shared/lib/format';
import { Button } from '@/shared/ui/Button';
import { Badge } from '@/shared/ui/Badge';
import { Panel, PanelHeading } from '@/shared/ui/Panel';

export function HistoryPage() {
  const { history, notifications } = useServices();
  const [entries, setEntries] = useState<readonly HistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const next = await history.list();
      setEntries(next);
      setError(null);
    } catch {
      setEntries([]);
      setError('Download history could not be read from this browser.');
    }
  }, [history]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const remove = async (id: string) => {
    try {
      await history.remove(id);
      await refresh();
    } catch {
      notifications.push({
        variant: 'error',
        title: 'Could not remove entry',
        message: 'The browser refused the history update.',
      });
    }
  };

  const clear = async () => {
    setBusy(true);
    try {
      await history.clear();
      setConfirmingClear(false);
      await refresh();
      notifications.push({
        variant: 'info',
        title: 'History cleared',
        message: 'No download records remain on this device.',
      });
    } catch {
      notifications.push({
        variant: 'error',
        title: 'Could not clear history',
        message: 'The browser refused to clear the history store.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <section>
        <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
          Download history
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted">
          Only the host, file name, size and completion time are stored. Full URLs,
          query strings and tokens are never persisted.
        </p>
      </section>

      <Panel>
        <PanelHeading
          icon={<History className="h-4 w-4" aria-hidden="true" />}
          eyebrow="On this device"
          title="Completed downloads"
          description={
            entries === null
              ? 'Loading records…'
              : `${entries.length} ${entries.length === 1 ? 'record' : 'records'}`
          }
          action={
            entries && entries.length > 0 ? (
              confirmingClear ? (
                <div className="flex gap-2">
                  <Button
                    variant="danger"
                    size="sm"
                    loading={busy}
                    onClick={() => {
                      void clear();
                    }}
                  >
                    Confirm clear
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setConfirmingClear(false)}
                  >
                    Keep
                  </Button>
                </div>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={() => setConfirmingClear(true)}
                >
                  Clear all
                </Button>
              )
            ) : null
          }
        />

        {entries === null ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Reading history…
          </div>
        ) : null}

        {error ? (
          <p className="rounded-lg border border-warning/30 bg-warning/5 p-3 text-xs text-muted">
            {error}
          </p>
        ) : null}

        {entries && entries.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-line bg-panel/60 text-faint">
              <Download className="h-5 w-5" aria-hidden="true" />
            </div>
            <p className="text-sm font-medium text-ink">No downloads recorded yet</p>
            <p className="max-w-sm text-xs leading-relaxed text-muted">
              Finish a download from the Download tab and it will appear here. History
              stays in this browser.
            </p>
          </div>
        ) : null}

        {entries && entries.length > 0 ? (
          <ul className="divide-y divide-line/70">
            {entries.map((entry) => (
              <li key={entry.id} className="flex items-center gap-3 py-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-panel/60 text-brand">
                  {entry.method === 'file-system-access' ? (
                    <HardDrive className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <MonitorDown className="h-4 w-4" aria-hidden="true" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink" title={entry.fileName}>
                    {entry.fileName}
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-faint">
                    <span className="sv-mono">{entry.host}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(entry.sizeBytes)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatDateTime(entry.completedAt)}</span>
                  </p>
                </div>
                <Badge
                  variant={entry.method === 'file-system-access' ? 'success' : 'neutral'}
                  className="hidden sm:inline-flex"
                >
                  {entry.method === 'file-system-access' ? 'Saved' : 'Browser'}
                </Badge>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove ${entry.fileName} from history`}
                  onClick={() => {
                    void remove(entry.id);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </Panel>

      <div className="flex items-start gap-2 rounded-xl border border-line bg-panel/40 p-4">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
        <p className="text-[11px] leading-relaxed text-muted">
          History is stored in IndexedDB when available, with a memory-only fallback when
          the browser blocks it. Clearing site data or using a private window removes it.
        </p>
      </div>
    </div>
  );
}
