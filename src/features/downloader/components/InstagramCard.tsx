import { useEffect, useState, type ReactNode } from 'react';
import {
  Camera,
  Download,
  ExternalLink,
  FileImage,
  FileVideo,
  RefreshCw,
  Save,
  ShieldAlert,
} from 'lucide-react';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Panel } from '@/shared/ui/Panel';
import { formatBytes } from '@/shared/lib/format';
import type { DownloaderState } from '../download-session-state';
import { canCancel, isInstagramAssetPrepared } from '../download-session-state';
import type {
  InstagramAssetInspection,
  InstagramInspection,
} from '@/engines/instagram/types';
import { instagramStatusLabel } from '@/engines/instagram/types';
import { instagramContentLabel } from '@/engines/instagram/url';

export function InstagramCard({
  instagram,
  state,
  onDownloadAsset,
  onSavePrepared,
  onCancel,
  onReinspect,
}: {
  readonly instagram: InstagramInspection;
  readonly state: DownloaderState;
  readonly onDownloadAsset: (assetId: string) => void;
  readonly onSavePrepared: () => void;
  readonly onCancel: () => void;
  readonly onReinspect: () => void;
}) {
  const [videoError, setVideoError] = useState(false);
  const [posterError, setPosterError] = useState(false);
  const busy = canCancel(state);
  const accessible = instagram.items.filter((item) => item.inspection?.accessible);
  const video = accessible.find((item) => item.asset.role === 'video');
  const image = accessible.find((item) => item.asset.role === 'image');
  const carouselItems = instagram.items.filter((item) => item.asset.isPoster !== true);
  const isCarousel = carouselItems.length > 1;
  const blocked =
    instagram.status === 'cors-blocked' ||
    instagram.status === 'login-required' ||
    instagram.status === 'not-found' ||
    instagram.status === 'rate-limited' ||
    instagram.status === 'network-error';

  useEffect(() => {
    setVideoError(false);
    setPosterError(false);
  }, [instagram.thumbnailUrl, instagram.status, video?.asset.url]);

  const showEmbed = blocked || (!video && !instagram.thumbnailUrl);
  const previewVideo =
    video?.inspection && video.inspection.playback.supported && !videoError
      ? video
      : null;
  const posterUrl = instagram.thumbnailUrl;
  const showPoster = posterUrl !== null && !posterError;

  return (
    <Panel className="overflow-hidden p-0">
      <div className="p-5 pb-4 sm:p-6 sm:pb-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Badge variant="brand" dot>
            <Camera className="h-3 w-3" aria-hidden="true" />
            Instagram {instagramContentLabel(instagram.contentType)}
          </Badge>
          <Badge
            variant={
              instagram.status === 'ok'
                ? 'success'
                : instagram.status === 'partial'
                  ? 'warning'
                  : 'danger'
            }
            dot
          >
            {instagramStatusLabel(instagram.status)}
          </Badge>
          {isCarousel ? (
            <Badge variant="neutral">{carouselItems.length} media items</Badge>
          ) : null}
        </div>

        <h2 className="text-xl font-semibold tracking-tight text-ink sm:text-2xl">
          {instagram.title ?? `Instagram ${instagramContentLabel(instagram.contentType)}`}
        </h2>
        {instagram.caption ? (
          <p className="mt-1.5 line-clamp-3 max-w-2xl whitespace-pre-line text-sm leading-relaxed text-muted">
            {instagram.caption}
          </p>
        ) : null}
      </div>

      <div className="relative border-y border-line bg-black/90">
        {previewVideo && previewVideo.inspection ? (
          <video
            key={previewVideo.asset.url}
            className="aspect-video max-h-[520px] w-full bg-black object-contain"
            src={previewVideo.asset.url}
            poster={previewVideo.asset.thumbnailUrl ?? instagram.thumbnailUrl ?? undefined}
            controls
            playsInline
            preload="metadata"
            aria-label="Instagram video preview"
            onError={() => setVideoError(true)}
          />
        ) : null}

        {!previewVideo && showPoster && posterUrl ? (
          <div className="flex max-h-[520px] items-center justify-center bg-[radial-gradient(circle_at_center,rgba(148,163,184,0.14),transparent_65%)] p-4">
            <img
              key={posterUrl}
              className="max-h-[500px] w-auto max-w-full rounded-lg object-contain shadow-2xl"
              src={posterUrl}
              alt="Instagram media thumbnail"
              referrerPolicy="no-referrer"
              onError={() => setPosterError(true)}
            />
          </div>
        ) : null}

        {showEmbed ? (
          <div className="bg-[#0b0b0f]">
            <iframe
              key={instagram.target.embedUrl}
              src={instagram.target.embedUrl}
              title={`Instagram embed for ${instagram.target.shortcode}`}
              className="mx-auto block h-[620px] w-full max-w-[540px] border-0"
              loading="lazy"
              allow="encrypted-media; picture-in-picture; clipboard-write"
              allowFullScreen
              referrerPolicy="no-referrer"
            />
            <p className="border-t border-white/10 px-4 py-2 text-center text-[11px] text-slate-400">
              Official Instagram embed. Cross-origin iframe content cannot be read or
              downloaded by SaveVideos.
            </p>
          </div>
        ) : null}

        {!showEmbed && !previewVideo && !showPoster ? (
          <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 px-6 text-center">
            <ShieldAlert className="h-6 w-6 text-slate-400" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-200">No preview available</p>
            <p className="max-w-md text-xs text-slate-400">
              Instagram did not expose a readable thumbnail to this browser.
            </p>
          </div>
        ) : null}
      </div>

      <div className="space-y-4 p-5 sm:p-6">
        {accessible.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            {video ? (
              <AssetButton
                label="Download Video"
                asset={video}
                state={state}
                busy={busy}
                onDownload={onDownloadAsset}
                onSave={onSavePrepared}
                icon={<FileVideo className="h-4 w-4" aria-hidden="true" />}
              />
            ) : null}
            {image ? (
              <AssetButton
                label={
                  video
                    ? image.asset.isPoster
                      ? 'Download Thumbnail'
                      : 'Download Image'
                    : 'Download Image'
                }
                asset={image}
                state={state}
                busy={busy}
                onDownload={onDownloadAsset}
                onSave={onSavePrepared}
                icon={<FileImage className="h-4 w-4" aria-hidden="true" />}
              />
            ) : null}
            {busy ? (
              <Button variant="secondary" size="md" onClick={onCancel}>
                Cancel
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="rounded-xl border border-danger/25 bg-danger/5 p-4">
            <p className="flex items-start gap-2 text-sm leading-relaxed text-muted">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
              {instagram.reason ??
                'Instagram did not permit this browser to read any downloadable resource.'}
            </p>
          </div>
        )}

        {instagram.status === 'partial' ? (
          <p className="rounded-lg border border-warning/25 bg-warning/5 p-3 text-xs leading-relaxed text-muted">
            {instagram.reason}
          </p>
        ) : null}

        {isCarousel ? (
          <div>
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-faint">
              Carousel items
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {carouselItems.map((item, index) => (
                <CarouselItem
                  key={item.asset.id}
                  item={item}
                  index={index}
                  state={state}
                  busy={busy}
                  onDownload={onDownloadAsset}
                  onSave={onSavePrepared}
                />
              ))}
            </div>
          </div>
        ) : null}

        {instagram.warnings.length > 0 ? (
          <ul className="space-y-1.5">
            {instagram.warnings.map((warning) => (
              <li
                key={warning}
                className="rounded-lg border border-line bg-canvas/40 p-2.5 text-[11px] leading-relaxed text-muted"
              >
                {warning}
              </li>
            ))}
          </ul>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-4">
          <a
            href={instagram.target.pageUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-brand hover:underline"
          >
            Open post on Instagram
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
          <Button
            variant="ghost"
            size="sm"
            onClick={onReinspect}
            icon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
          >
            Re-inspect
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function AssetButton({
  label,
  asset,
  state,
  busy,
  onDownload,
  onSave,
  icon,
}: {
  readonly label: string;
  readonly asset: InstagramAssetInspection;
  readonly state: DownloaderState;
  readonly busy: boolean;
  readonly onDownload: (assetId: string) => void;
  readonly onSave: () => void;
  readonly icon: ReactNode;
}) {
  if (!asset.inspection?.accessible) {
    return (
      <Badge variant="warning" dot>
        {label.replace('Download ', '')} not readable
      </Badge>
    );
  }

  const prepared = isInstagramAssetPrepared(state, asset.asset.id);
  return (
    <Button
      variant="primary"
      size="md"
      disabled={busy && !prepared}
      loading={busy && state.instagramAssetId === asset.asset.id}
      icon={prepared ? <Save className="h-4 w-4" aria-hidden="true" /> : icon}
      onClick={() => {
        if (prepared) onSave();
        else onDownload(asset.asset.id);
      }}
    >
      {prepared ? 'Save to device' : label}
    </Button>
  );
}

function CarouselItem({
  item,
  index,
  state,
  busy,
  onDownload,
  onSave,
}: {
  readonly item: InstagramAssetInspection;
  readonly index: number;
  readonly state: DownloaderState;
  readonly busy: boolean;
  readonly onDownload: (assetId: string) => void;
  readonly onSave: () => void;
}) {
  const inspection = item.inspection;
  const readable = inspection?.accessible === true;
  const prepared = isInstagramAssetPrepared(state, item.asset.id);
  const poster =
    item.asset.role === 'video'
      ? item.asset.thumbnailUrl ?? null
      : inspection?.finalUrl ?? item.asset.thumbnailUrl ?? null;

  return (
    <div className="rounded-xl border border-line bg-panel/60 p-3">
      <div className="relative mb-2.5 flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-black/80">
        {poster ? (
          <img
            src={poster}
            alt={`Carousel item ${index + 1}`}
            className="h-full w-full object-contain"
            referrerPolicy="no-referrer"
            loading="lazy"
          />
        ) : (
          <FileImage className="h-6 w-6 text-slate-500" aria-hidden="true" />
        )}
        <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/70 px-2 py-0.5 text-[10px] font-medium text-white">
          {item.asset.role === 'video' ? (
            <FileVideo className="h-3 w-3" aria-hidden="true" />
          ) : (
            <FileImage className="h-3 w-3" aria-hidden="true" />
          )}
          {item.asset.role}
        </span>
      </div>

      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-xs font-medium text-ink" title={inspection?.fileName}>
            {inspection?.fileName ?? `Item ${index + 1}`}
          </p>
          <p className="mt-0.5 text-[11px] text-faint">
            {inspection?.contentLength != null
              ? formatBytes(inspection.contentLength)
              : 'Size unknown'}
            {item.asset.width && item.asset.height
              ? ` · ${item.asset.width}×${item.asset.height}`
              : ''}
          </p>
        </div>
        {readable ? (
          <Button
            variant="secondary"
            size="sm"
            disabled={busy && !prepared}
            loading={busy && state.instagramAssetId === item.asset.id}
            icon={
              prepared ? (
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
              )
            }
            onClick={() => {
              if (prepared) onSave();
              else onDownload(item.asset.id);
            }}
          >
            {prepared ? 'Save' : 'Download'}
          </Button>
        ) : (
          <Badge variant="warning">Not readable</Badge>
        )}
      </div>
    </div>
  );
}
