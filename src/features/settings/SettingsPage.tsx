import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  HardDrive,
  Info,
  Loader2,
  RefreshCw,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  useServices,
  useSettingsState,
} from '@/app/context';
import { Button } from '@/shared/ui/Button';
import { Badge } from '@/shared/ui/Badge';
import { Panel, PanelHeading } from '@/shared/ui/Panel';
import { Segmented, Toggle } from '@/shared/ui/Toggle';
import type { StoragePreference } from '@/engines/storage/types';
import type { QuotaSnapshot } from '@/engines/storage/quota-manager';
import type { StorageUsageReport } from '@/app/services-contract';
import { describeCapabilities } from '@/platform/browser-capabilities';
import { formatBytes } from '@/shared/lib/format';
import type { ThemePreference } from './settings-store';

const THEME_OPTIONS: ReadonlyArray<{ value: ThemePreference; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
];

const STORAGE_OPTIONS: ReadonlyArray<{ value: StoragePreference; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'opfs', label: 'OPFS' },
  { value: 'indexeddb', label: 'IndexedDB' },
  { value: 'memory', label: 'Memory' },
];

export function SettingsPage() {
  const { settings, capabilities, config, maintenance, quota, notifications } = useServices();
  const current = useSettingsState();
  const [usage, setUsage] = useState<{
    reports: readonly StorageUsageReport[];
    quota: QuotaSnapshot;
  } | null>(null);
  const [loadingUsage, setLoadingUsage] = useState(false);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [persistence, setPersistence] = useState<string | null>(null);

  const loadUsage = useCallback(async () => {
    setLoadingUsage(true);
    try {
      setUsage(await maintenance.usage());
    } catch {
      setUsage(null);
    } finally {
      setLoadingUsage(false);
    }
  }, [maintenance]);

  useEffect(() => {
    void loadUsage();
  }, [loadUsage]);

  const clearTemporary = async () => {
    setClearing(true);
    try {
      const result = await maintenance.clearTemporary();
      setConfirmingClear(false);
      await loadUsage();
      notifications.push({
        variant: result.failed > 0 ? 'warning' : 'success',
        title: 'Temporary storage cleared',
        message:
          result.failed > 0
            ? `${result.deleted} assets removed, ${result.failed} could not be removed.`
            : `${result.deleted} temporary ${result.deleted === 1 ? 'asset' : 'assets'} removed.`,
      });
    } catch {
      notifications.push({
        variant: 'error',
        title: 'Cleanup failed',
        message: 'The browser refused to remove temporary storage.',
      });
    } finally {
      setClearing(false);
    }
  };

  const requestPersistence = async () => {
    const result = await quota.requestPersistence();
    setPersistence(result);
    if (result === 'granted') {
      notifications.push({
        variant: 'success',
        title: 'Persistent storage granted',
        message: 'The browser will avoid evicting SaveVideos data automatically.',
      });
    } else if (result === 'denied') {
      notifications.push({
        variant: 'warning',
        title: 'Persistent storage denied',
        message: 'Downloads still work, but the browser may evict temporary data.',
      });
    } else {
      notifications.push({
        variant: 'info',
        title: 'Persistence not supported',
        message: 'This browser does not expose the persistent-storage request.',
      });
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <section>
        <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
          Settings
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted">
          Preferences are saved in this browser only. Storage and capability details are
          detected at runtime so the interface never claims something the browser cannot do.
        </p>
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel>
          <PanelHeading
            icon={<Settings2 className="h-4 w-4" aria-hidden="true" />}
            eyebrow="Experience"
            title="Appearance and behaviour"
          />
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-4 py-1">
              <div>
                <p className="text-sm font-medium text-ink">Theme</p>
                <p className="mt-1 text-xs text-muted">
                  System follows your operating system preference.
                </p>
              </div>
              <Segmented
                label="Theme"
                value={current.theme}
                options={THEME_OPTIONS}
                onChange={(theme) => settings.update({ theme })}
              />
            </div>
            <div className="border-t border-line/70" />
            <Toggle
              label="Prepare automatically after inspection"
              description="When a directly readable source is found, buffering starts without an extra click. You can still cancel at any time."
              checked={current.autoPrepare}
              onChange={(autoPrepare) => settings.update({ autoPrepare })}
            />
            <div className="border-t border-line/70" />
            <Toggle
              label="Keep download history"
              description="Stores host, file name, size and time in IndexedDB. Full URLs are never saved."
              checked={current.recordHistory}
              onChange={(recordHistory) => settings.update({ recordHistory })}
            />
            <div className="border-t border-line/70" />
            <div className="flex flex-col gap-3 py-1 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-ink">Storage preference</p>
                <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted">
                  Auto prefers OPFS, then IndexedDB, then a limited memory fallback.
                </p>
              </div>
              <Segmented
                label="Storage backend preference"
                value={current.storagePreference}
                options={STORAGE_OPTIONS}
                onChange={(storagePreference) => settings.update({ storagePreference })}
              />
            </div>
          </div>
        </Panel>

        <Panel>
          <PanelHeading
            icon={<Database className="h-4 w-4" aria-hidden="true" />}
            eyebrow="Storage"
            title="Temporary media and quota"
            description={
              usage?.quota.supported
                ? `Browser reports ${formatBytes(
                    usage.quota.availableBytes,
                  )} available of ${formatBytes(usage.quota.quotaBytes)}.`
                : 'This browser does not report quota.'
            }
            action={
              <Button
                variant="ghost"
                size="sm"
                aria-label="Refresh storage estimate"
                onClick={() => {
                  void loadUsage();
                }}
                loading={loadingUsage}
                icon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
              />
            }
          />

          <div className="space-y-2.5">
            {usage?.reports.length ? (
              usage.reports.map((report) => (
                <div
                  key={report.adapterKind}
                  className="flex items-center justify-between gap-3 rounded-lg border border-line bg-canvas/40 px-3 py-2"
                >
                  <span className="text-xs font-medium text-ink">
                    {report.adapterKind === 'opfs'
                      ? 'Origin Private File System'
                      : report.adapterKind === 'indexeddb'
                        ? 'IndexedDB'
                        : 'Memory'}
                  </span>
                  <span className="sv-mono text-[11px] text-muted">
                    {report.temporaryBytes === null
                      ? 'Unavailable'
                      : `${formatBytes(report.temporaryBytes)} temporary`}
                  </span>
                </div>
              ))
            ) : (
              <p className="flex items-center gap-2 py-2 text-xs text-muted">
                {loadingUsage ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Info className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {loadingUsage ? 'Reading storage…' : 'No storage backends reported.'}
              </p>
            )}
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            {confirmingClear ? (
              <>
                <Button
                  variant="danger"
                  size="sm"
                  loading={clearing}
                  icon={<Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={() => {
                    void clearTemporary();
                  }}
                >
                  Delete temporary files
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmingClear(false)}
                >
                  Cancel
                </Button>
              </>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                icon={<Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => setConfirmingClear(true)}
              >
                Clear temporary storage
              </Button>
            )}
            {capabilities.persistentStorage ? (
              <Button
                variant="ghost"
                size="sm"
                icon={<HardDrive className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => {
                  void requestPersistence();
                }}
              >
                Request persistent storage
              </Button>
            ) : null}
          </div>

          {persistence ? (
            <p className="mt-3 text-[11px] text-muted">
              Last persistence request: <span className="text-ink">{persistence}</span>
            </p>
          ) : null}

          <p className="mt-4 flex items-start gap-1.5 border-t border-line/70 pt-3 text-[11px] leading-relaxed text-faint">
            <ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Prepared files are temporary. They are deleted after download, cancellation,
            or the retention window ({Math.round(config.tempAssetTtlMs / 3_600_000)} hours).
          </p>
        </Panel>
      </div>

      <Panel>
        <PanelHeading
          icon={<SlidersHorizontal className="h-4 w-4" aria-hidden="true" />}
          eyebrow="Runtime"
          title="Browser capabilities"
          description="Detected in this tab. Results can differ in private windows or older browsers."
        />
        <ul className="grid gap-2.5 sm:grid-cols-2">
          {describeCapabilities(capabilities).map((check) => (
            <li
              key={check.id}
              className="flex items-start gap-2.5 rounded-lg border border-line bg-canvas/40 p-3"
            >
              {check.available ? (
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0 text-success"
                  aria-hidden="true"
                />
              ) : (
                <XCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-faint"
                  aria-hidden="true"
                />
              )}
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-xs font-medium text-ink">
                  {check.label}
                  <Badge variant={check.available ? 'success' : 'neutral'}>
                    {check.available ? 'Available' : 'Unavailable'}
                  </Badge>
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted">
                  {check.detail}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel>
        <PanelHeading
          icon={<Info className="h-4 w-4" aria-hidden="true" />}
          eyebrow="Build configuration"
          title="Limits"
          description="Public, build-time values. There are no secrets because there is no backend."
        />
        <dl className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          <ConfigRow label="Maximum file size" value={formatBytes(config.maxBufferBytes)} />
          <ConfigRow
            label="Memory fallback limit"
            value={formatBytes(config.memoryFallbackLimitBytes)}
          />
          <ConfigRow label="Retention window" value={`${Math.round(config.tempAssetTtlMs / 3_600_000)} h`} />
          <ConfigRow label="Inspection timeout" value={`${config.inspectionTimeoutMs / 1000} s`} />
          <ConfigRow label="History entries" value={String(config.historyLimit)} />
          <ConfigRow
            label="HTTP allowlist"
            value={
              config.allowHttpHosts.length === 0
                ? 'None (development only)'
                : config.allowHttpHosts.join(', ')
            }
          />
        </dl>
      </Panel>
    </div>
  );
}

function ConfigRow({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="rounded-lg border border-line bg-canvas/40 px-3 py-2">
      <dt className="text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
        {label}
      </dt>
      <dd className="sv-mono mt-0.5 break-all text-xs text-ink">{value}</dd>
    </div>
  );
}
