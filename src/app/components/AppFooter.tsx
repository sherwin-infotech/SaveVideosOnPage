import { Code2, Lock, ServerOff } from 'lucide-react';

export function AppFooter() {
  return (
    <footer className="border-t border-line/60 bg-panel/30">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 px-4 py-6 text-[11px] leading-relaxed text-faint sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:px-8">
        <p className="flex items-start gap-1.5">
          <ServerOff className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Static site. No backend, no proxy, no analytics. Media is fetched by your
          browser only when you ask.
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            URLs are never persisted
          </span>
          <a
            href="https://github.com/"
            target="_blank"
            rel="noreferrer noopener"
            className="flex items-center gap-1.5 hover:text-muted"
          >
            <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
            Project
          </a>
          <span>M0 · Foundation</span>
        </div>
      </div>
    </footer>
  );
}
