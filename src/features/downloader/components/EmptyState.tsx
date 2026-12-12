import { ArrowRight, Camera, FileAudio, FileImage, FileVideo, Layers, ShieldCheck } from 'lucide-react';

const SUPPORTED = [
  {
    icon: FileVideo,
    label: 'Video',
    detail: 'MP4, WebM, MOV and other formats your browser can read',
  },
  {
    icon: FileAudio,
    label: 'Audio',
    detail: 'MP3, M4A, OGG, WAV and similar direct files',
  },
  {
    icon: FileImage,
    label: 'Images',
    detail: 'PNG, JPEG, WebP, GIF and AVIF (SVG is refused for safety)',
  },
  {
    icon: Camera,
    label: 'Instagram',
    detail: 'Public Reels, photo posts and carousels when Instagram permits browser reads',
  },
] as const;

export function EmptyState() {
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)]">
      <div className="sv-panel relative overflow-hidden p-6 sm:p-7">
        <div className="sv-ghost-grid pointer-events-none absolute inset-0 opacity-70" />
        <div className="relative">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-faint">
            How it works
          </p>
          <ol className="mt-3 space-y-4">
            {[
              {
                title: 'Validate and inspect',
                body: 'We check the URL policy, then read safe response headers to learn the type, size and range support.',
              },
              {
                title: 'Stream into private storage',
                body: 'Bytes are written incrementally to OPFS (or a chunked IndexedDB fallback) while progress reflects real writes.',
              },
              {
                title: 'Hand off only when complete',
                body: 'The download button appears after the stream is verified, so a partial file is never presented as ready.',
              },
            ].map((step, index) => (
              <li key={step.title} className="flex gap-3">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-brand/30 bg-brand/10 text-[11px] font-semibold text-brand">
                  {index + 1}
                </span>
                <div>
                  <p className="text-sm font-medium text-ink">{step.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-5 flex items-start gap-1.5 text-[11px] leading-relaxed text-faint">
            <ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Cross-origin servers must allow browser reads (CORS). When they don&apos;t,
            SaveVideos says so instead of hiding it behind a proxy.
          </p>
        </div>
      </div>

      <div className="sv-panel p-5 sm:p-6">
        <div className="mb-3 flex items-center gap-2">
          <Layers className="h-4 w-4 text-brand" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-ink">Supported sources</h2>
        </div>
        <ul className="space-y-3">
          {SUPPORTED.map(({ icon: Icon, label, detail }) => (
            <li key={label} className="flex gap-2.5">
              <Icon className="mt-0.5 h-4 w-4 shrink-0 text-faint" aria-hidden="true" />
              <div>
                <p className="text-xs font-medium text-ink">{label}</p>
                <p className="text-[11px] leading-relaxed text-muted">{detail}</p>
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-4 rounded-lg border border-warning/25 bg-warning/5 p-3">
          <p className="text-[11px] leading-relaxed text-muted">
            <span className="font-medium text-warning">Not promised:</span> YouTube,
            TikTok, private accounts or any page that needs login bypass, DRM removal or a
            private API. Instagram posts are attempted only through public browser
            requests; blocked posts show the official embed.
          </p>
        </div>
        <p className="mt-4 flex items-center gap-1 text-[11px] text-faint">
          Start by pasting a media or Instagram link
          <ArrowRight className="h-3 w-3" aria-hidden="true" />
        </p>
      </div>
    </div>
  );
}
