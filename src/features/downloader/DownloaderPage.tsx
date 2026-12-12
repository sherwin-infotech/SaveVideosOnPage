import { useState } from 'react';
import { Sparkles, ShieldCheck, Link2 } from 'lucide-react';
import { useServices, useSessionState } from '@/app/context';
import { Badge } from '@/shared/ui/Badge';
import { UrlBar } from './components/UrlBar';
import { StatusCard } from './components/StatusCard';
import { PreviewCard } from './components/PreviewCard';
import { DetailsPanel } from './components/DetailsPanel';
import { EmptyState } from './components/EmptyState';
import { InstagramCard } from './components/InstagramCard';

export function DownloaderPage() {
  const state = useSessionState();
  const { session, notifications } = useServices();
  const [url, setUrl] = useState(state.url ?? '');
  const [pasting, setPasting] = useState(false);

  const inspectUrl = (value: string) => {
    const trimmed = value.trim();
    if (trimmed.length === 0) return;
    void session.inspect(trimmed);
  };

  const handlePaste = async () => {
    if (!navigator.clipboard?.readText) {
      notifications.push({
        variant: 'warning',
        title: 'Clipboard access unavailable',
        message: 'Paste the URL with your keyboard (Ctrl+V or Cmd+V).',
      });
      return;
    }
    setPasting(true);
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) {
        setUrl(text);
        inspectUrl(text);
      } else {
        notifications.push({
          variant: 'info',
          title: 'Clipboard is empty',
          message: 'Copy an Instagram post or media link, then press Paste again.',
        });
      }
    } catch {
      notifications.push({
        variant: 'warning',
        title: 'Clipboard permission denied',
        message: 'Allow clipboard access or paste the URL with your keyboard.',
      });
    } finally {
      setPasting(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <section className="sv-rise-in">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Badge variant="brand" dot>
            Instagram-aware · no proxy
          </Badge>
          <Badge variant="neutral">Browser-only</Badge>
        </div>
        <h1 className="sv-hero-gradient text-3xl font-semibold tracking-tight sm:text-4xl">
          Save a reel, video or image — straight from the source.
        </h1>
        <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-muted">
          Paste a public Instagram post or a direct media URL. SaveVideos inspects it
          in your browser, streams readable bytes into private storage, and only marks
          the file ready when every byte has arrived. No upload, no account, no server
          in the middle.
        </p>
      </section>

      <UrlBar
        url={url}
        phase={state.phase}
        pasting={pasting}
        onUrlChange={setUrl}
        onSubmit={() => inspectUrl(url)}
        onPaste={() => {
          void handlePaste();
        }}
        onPasteText={(text) => {
          setUrl(text);
          inspectUrl(text);
        }}
        onClear={() => setUrl('')}
      />

      {state.phase === 'idle' ? <EmptyState /> : null}

      {state.instagram ? (
        <div className="flex min-w-0 flex-col gap-5">
          <InstagramCard
            instagram={state.instagram}
            state={state}
            onDownloadAsset={(assetId) => {
              void session.downloadInstagramAsset(assetId);
            }}
            onSavePrepared={() => {
              void session.download();
            }}
            onCancel={() => {
              void session.cancel();
            }}
            onReinspect={() => {
              if (state.instagram) inspectUrl(state.instagram.target.pageUrl);
            }}
          />
          {state.instagramAssetId ? (
            <StatusCard
              state={state}
              showPrepare={false}
              onPrepare={() => {
                void session.startPreparation();
              }}
              onDownload={() => {
                void session.download();
              }}
              onCancel={() => {
                void session.cancel();
              }}
              onReset={() => {
                void session.reset();
              }}
              onDismissError={() => session.dismissError()}
            />
          ) : null}
        </div>
      ) : state.inspection ? (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
          <div className="flex min-w-0 flex-col gap-5">
            {state.phase !== 'unsupported' ? (
              <PreviewCard
                inspection={state.inspection}
                previewOnly={state.decision?.mode === 'preview-only'}
              />
            ) : null}
            <StatusCard
              state={state}
              onPrepare={() => {
                void session.startPreparation();
              }}
              onDownload={() => {
                void session.download();
              }}
              onCancel={() => {
                void session.cancel();
              }}
              onReset={() => {
                void session.reset();
              }}
              onDismissError={() => session.dismissError()}
            />
          </div>
          <DetailsPanel state={state} />
        </div>
      ) : null}

      {!state.instagram &&
      !state.inspection &&
      (state.phase === 'failed' || state.phase === 'unsupported') &&
      state.error ? (
        <div className="sv-panel border-danger/30 p-5" role="alert">
          <p className="text-sm font-semibold text-ink">{state.error.title}</p>
          <p className="mt-1 text-sm text-muted">{state.error.message}</p>
          {state.error.hint ? (
            <p className="mt-2 text-xs leading-relaxed text-faint">{state.error.hint}</p>
          ) : null}
        </div>
      ) : null}

      <EditorialStrip />
    </div>
  );
}

function EditorialStrip() {
  const items = [
    {
      icon: Link2,
      title: 'Instagram-aware',
      body: 'Public Reels, photos and carousels are inspected in your browser. When Instagram blocks reads, the official embed is shown instead of a proxy.',
    },
    {
      icon: ShieldCheck,
      title: 'Safety checks first',
      body: 'HTTPS, public destinations and redirect targets are validated before bytes are read.',
    },
    {
      icon: Sparkles,
      title: 'Real progress',
      body: 'Progress reflects bytes actually written to storage — never a timer or a fake preview.',
    },
  ] as const;

  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {items.map(({ icon: Icon, title, body }) => (
        <div key={title} className="sv-panel-subtle p-4">
          <div className="mb-2 flex items-center gap-2 text-brand">
            <Icon className="h-4 w-4" aria-hidden="true" />
            <p className="text-xs font-semibold uppercase tracking-[0.12em]">{title}</p>
          </div>
          <p className="text-xs leading-relaxed text-muted">{body}</p>
        </div>
      ))}
    </div>
  );
}
