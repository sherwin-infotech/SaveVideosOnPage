import { useEffect, useState } from 'react';
import { FileAudio, FileImage, FileVideo, VideoOff } from 'lucide-react';
import { Badge } from '@/shared/ui/Badge';
import { Panel, PanelHeading } from '@/shared/ui/Panel';
import { previewElementFor } from '@/engines/playback/playback-support';
import type { MediaInspection } from '@/engines/inspection/types';

export function PreviewCard({
  inspection,
  previewOnly,
}: {
  readonly inspection: MediaInspection;
  readonly previewOnly: boolean;
}) {
  const [mediaError, setMediaError] = useState(false);

  useEffect(() => {
    setMediaError(false);
  }, [inspection.finalUrl]);

  const element = previewElementFor(inspection.kind);
  const canRender = inspection.playback.supported && !mediaError && element !== null;

  return (
    <Panel className="overflow-hidden p-0">
      <div className="p-5 pb-4 sm:p-6 sm:pb-4">
        <PanelHeading
          eyebrow="Preview"
          title={inspection.fileName}
          description="Played directly from the source. This preview is not the prepared file."
          icon={
            inspection.kind === 'audio' ? (
              <FileAudio className="h-4 w-4" aria-hidden="true" />
            ) : inspection.kind === 'image' ? (
              <FileImage className="h-4 w-4" aria-hidden="true" />
            ) : (
              <FileVideo className="h-4 w-4" aria-hidden="true" />
            )
          }
          action={
            <div className="flex flex-wrap justify-end gap-1.5">
              {previewOnly ? (
                <Badge variant="warning" dot>
                  Preview only
                </Badge>
              ) : (
                <Badge variant="brand" dot>
                  {inspection.mime.mimeType ?? 'Media'}
                </Badge>
              )}
            </div>
          }
        />
      </div>

      <div className="relative border-y border-line bg-black/90">
        {canRender && element === 'video' ? (
          <video
            key={inspection.finalUrl}
            className="aspect-video max-h-[420px] w-full bg-black object-contain"
            src={inspection.finalUrl}
            controls
            playsInline
            preload="metadata"
            aria-label={`Preview of ${inspection.fileName}`}
            onError={() => setMediaError(true)}
          />
        ) : null}

        {canRender && element === 'audio' ? (
          <div className="flex flex-col items-center gap-5 bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 px-6 py-12">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-indigo-200">
              <FileAudio className="h-7 w-7" aria-hidden="true" />
            </div>
            <audio
              key={inspection.finalUrl}
              className="w-full max-w-md"
              src={inspection.finalUrl}
              controls
              preload="metadata"
              aria-label={`Audio preview of ${inspection.fileName}`}
              onError={() => setMediaError(true)}
            />
          </div>
        ) : null}

        {canRender && element === 'img' ? (
          <div className="flex max-h-[420px] items-center justify-center bg-[radial-gradient(circle_at_center,rgba(148,163,184,0.14),transparent_65%)] p-4">
            <img
              key={inspection.finalUrl}
              className="max-h-[390px] w-auto max-w-full rounded-lg object-contain shadow-2xl"
              src={inspection.finalUrl}
              alt={`Preview of ${inspection.fileName}`}
              onError={() => setMediaError(true)}
            />
          </div>
        ) : null}

        {!canRender ? (
          <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 px-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-slate-300">
              <VideoOff className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-medium text-slate-200">
                {mediaError ? 'Preview could not be rendered' : 'No inline preview'}
              </p>
              <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-400">
                {mediaError
                  ? 'The browser could not decode or load this source directly. If the bytes are readable, the file can still be prepared and saved for another player.'
                  : inspection.playback.reason ??
                    'This format is not playable in the current browser.'}
              </p>
            </div>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-[11px] text-faint sm:px-6">
        <span className="sv-mono">{inspection.host}</span>
        <span>
          Preview support:{' '}
          <span className="text-muted">
            {inspection.playback.confidence === 'no'
              ? 'unavailable'
              : inspection.playback.confidence}
          </span>
        </span>
      </div>
    </Panel>
  );
}
