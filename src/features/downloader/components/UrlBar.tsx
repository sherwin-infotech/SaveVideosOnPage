import { ArrowRight, ClipboardPaste, Link2, ShieldCheck, X } from 'lucide-react';
import { Button, IconButton } from '@/shared/ui/Button';
import type { DownloaderPhase } from '../download-session-state';

export function UrlBar({
  url,
  phase,
  pasting,
  onUrlChange,
  onSubmit,
  onPaste,
  onPasteText,
  onClear,
}: {
  readonly url: string;
  readonly phase: DownloaderPhase;
  readonly pasting: boolean;
  readonly onUrlChange: (value: string) => void;
  readonly onSubmit: () => void;
  readonly onPaste: () => void;
  readonly onPasteText: (text: string) => void;
  readonly onClear: () => void;
}) {
  const busy =
    phase === 'inspecting' ||
    phase === 'buffering' ||
    phase === 'preparing' ||
    phase === 'downloading';
  const canInspect = !busy && url.trim().length > 0;

  return (
    <form
      className="sv-panel p-3 sm:p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (canInspect) onSubmit();
      }}
    >
      <div className="flex flex-col gap-2.5 lg:flex-row">
        <div className="relative min-w-0 flex-1">
          <Link2
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
            aria-hidden="true"
          />
          <input
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            aria-label="Media URL"
            placeholder="https://www.instagram.com/reel/… or a direct media URL"
            value={url}
            onChange={(event) => onUrlChange(event.target.value)}
            onPaste={(event) => {
              const text = event.clipboardData.getData('text');
              if (!text.trim()) return;
              event.preventDefault();
              onPasteText(text.trim());
            }}
            className="h-12 w-full rounded-xl border border-line bg-canvas/60 pl-10 pr-11 text-sm text-ink placeholder:text-faint/80 transition focus:border-brand/50 focus:bg-canvas/80 focus:outline-none focus:ring-2 focus:ring-brand/15"
          />
          {url.length > 0 ? (
            <IconButton
              label="Clear URL"
              disabled={busy}
              onClick={onClear}
              className="absolute right-1.5 top-1.5"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </IconButton>
          ) : null}
        </div>

        <div className="flex shrink-0 gap-2">
          <Button
            variant="secondary"
            size="lg"
            loading={pasting}
            disabled={busy}
            onClick={onPaste}
            icon={<ClipboardPaste className="h-4 w-4" aria-hidden="true" />}
            className="flex-1 lg:flex-none"
          >
            Paste
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            disabled={!canInspect}
            loading={phase === 'inspecting'}
            icon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
            className="flex-1 lg:flex-none"
          >
            Inspect
          </Button>
        </div>
      </div>

      <p className="mt-2.5 flex items-start gap-1.5 px-1 text-[11px] leading-relaxed text-faint">
        <ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Instagram posts are inspected in your browser. Direct links are streamed from
        their source. SaveVideos has no proxy and never uploads the URL.
      </p>
    </form>
  );
}
