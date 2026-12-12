import { describe, expect, it, vi } from 'vitest';
import { DownloadSession } from '@/features/downloader/download-session';
import { SettingsStore } from '@/features/settings/settings-store';
import { createNoopThemeAdapter } from '@/features/settings/browser-theme';
import { NotificationStore } from '@/features/notifications/notification-store';
import { AssetLifecycle } from '@/engines/storage/lifecycle';
import { MemoryStorageAdapter } from '@/engines/storage/memory-storage';
import { createDefaultProcessingRegistry } from '@/engines/processing/registry';
import { DEFAULT_CONFIG } from '@/config/app-config';
import type { MediaInspection } from '@/engines/inspection/types';
import type { InstagramInspection } from '@/engines/instagram/types';
import type { StorageSelection } from '@/engines/storage/storage-factory';
import type { DownloadRequest, DownloadResult } from '@/engines/download/types';
import type { DeliveryResult } from '@/engines/download/delivery';
import type { TimerApi } from '@/engines/playback/blob-url-registry';
import type { NotificationStore as NotificationStoreType } from '@/features/notifications/notification-store';

const noTimers: TimerApi = { schedule: () => () => {} };

function inspection(overrides: Partial<MediaInspection> = {}): MediaInspection {
  return {
    requestedUrl: 'https://cdn.example.com/clip.mp4',
    finalUrl: 'https://cdn.example.com/clip.mp4',
    host: 'cdn.example.com',
    platform: {
      id: 'generic',
      label: 'cdn.example.com',
      isKnownPlatform: false,
      requiresExtraction: false,
      note: null,
    },
    mime: {
      mimeType: 'video/mp4',
      kind: 'video',
      extension: 'mp4',
      playlistFormat: null,
      source: 'header',
      warnings: [],
    },
    kind: 'video',
    playlistFormat: null,
    accessible: true,
    contentLength: 4,
    rangeSupport: 'supported',
    acceptRanges: true,
    fileName: 'clip.mp4',
    contentDisposition: null,
    etag: null,
    lastModified: null,
    playback: { supported: true, confidence: 'probably', reason: null },
    responseStatus: 200,
    warnings: [],
    inspectedAt: 0,
    ...overrides,
  };
}

interface Harness {
  readonly session: DownloadSession;
  readonly notifications: NotificationStoreType;
  readonly settings: SettingsStore;
  readonly adapter: MemoryStorageAdapter;
  readonly requests: DownloadRequest[];
  readonly lifecycle: AssetLifecycle;
  readonly history: { recordCompleted: ReturnType<typeof vi.fn> };
  readonly delivery: { deliver: ReturnType<typeof vi.fn> };
}

function createHarness(options: {
  inspectionResult?: MediaInspection | Error;
  instagramResult?: InstagramInspection;
  prepareError?: Error;
  deliverResult?: DeliveryResult;
} = {}): Harness {
  const adapter = new MemoryStorageAdapter({ limitBytes: 1024 * 1024 });
  const requests: DownloadRequest[] = [];
  const lifecycle = new AssetLifecycle();
  const history = { recordCompleted: vi.fn(async () => ({ id: 'h' })) };
  const delivery = {
    deliver: vi.fn(
      async (): Promise<DeliveryResult> =>
        options.deliverResult ?? {
          method: 'browser-download',
          fileName: 'clip.mp4',
          bytesWritten: 4,
        },
    ),
  };
  const settings = new SettingsStore({
    storage: null,
    theme: createNoopThemeAdapter(),
    initial: {
      theme: 'light',
      autoPrepare: true,
      storagePreference: 'memory',
      recordHistory: true,
    },
  });
  const notifications = new NotificationStore({
    scheduler: noTimers,
    clock: () => 0,
  });

  const selection: StorageSelection = {
    adapter,
    requested: 'memory',
    fellBack: false,
    notices: [],
  };

  const orchestrator = {
    async start(request: DownloadRequest): Promise<DownloadResult> {
      requests.push(request);
      if (options.prepareError) throw options.prepareError;
      const session = await request.storage.begin({
        name: request.source.fileName,
        mimeType: request.source.mimeType,
        expectedBytes: request.source.expectedBytes,
      });
      await session.write(new Uint8Array([1, 2, 3, 4]));
      const asset = await session.close();
      request.hooks?.onProgress?.({
        receivedBytes: 4,
        totalBytes: 4,
        percent: 100,
        rateBytesPerSecond: 10,
        resumedFromBytes: 0,
      });
      return { asset, bytesWritten: 4, totalBytes: 4, resumed: false, warnings: [] };
    },
  };

  const session = new DownloadSession({
    inspector: {
      async inspect() {
        if (options.inspectionResult instanceof Error) throw options.inspectionResult;
        return options.inspectionResult ?? inspection();
      },
    },
    instagram: {
      async inspect() {
        if (options.instagramResult) return options.instagramResult;
        throw new Error('Instagram adapter is not used by these tests.');
      },
    },
    registry: createDefaultProcessingRegistry({
      webAssembly: false,
      sharedArrayBuffer: false,
      crossOriginIsolated: false,
    }),
    storageFactory: { select: async () => selection } as never,
    quota: { assertCapacity: async () => ({}) } as never,
    lifecycle,
    orchestrator,
    delivery: delivery as never,
    history: history as never,
    settings,
    notifications,
    capabilities: {
      secureContext: true,
      responseStreaming: true,
      opfs: false,
      indexedDb: false,
      storageEstimate: false,
      persistentStorage: false,
      fileSystemAccess: false,
      saveFilePicker: false,
      clipboardRead: false,
      webAssembly: false,
      sharedArrayBuffer: false,
      crossOriginIsolated: false,
      canPlayType: () => '',
    },
    config: DEFAULT_CONFIG,
    policy: { allowHttpHosts: [] },
  });

  return { session, notifications, settings, adapter, requests, lifecycle, history, delivery };
}

describe('DownloadSession', () => {
  it('inspects, prepares, reports readiness and delivers a file', async () => {
    const harness = createHarness();
    await harness.session.inspect('https://cdn.example.com/clip.mp4');

    const ready = harness.session.getSnapshot();
    expect(ready.phase).toBe('ready');
    expect(ready.prepared).toMatchObject({
      fileName: 'clip.mp4',
      size: 4,
      storageKind: 'memory',
    });
    expect(harness.session.hasPreparedAsset).toBe(true);
    expect(harness.requests).toHaveLength(1);

    await harness.session.download();
    const completed = harness.session.getSnapshot();
    expect(completed.phase).toBe('completed');
    expect(completed.deliveryMethod).toBe('browser-download');
    expect(harness.history.recordCompleted).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'cdn.example.com',
        fileName: 'clip.mp4',
        sizeBytes: 4,
      }),
    );
    expect(harness.session.hasPreparedAsset).toBe(false);
  });

  it('does not automatically prepare when autoPrepare is off', async () => {
    const harness = createHarness();
    harness.settings.update({ autoPrepare: false });
    await harness.session.inspect('https://cdn.example.com/clip.mp4');
    expect(harness.session.getSnapshot().phase).toBe('preview-ready');

    await harness.session.startPreparation();
    expect(harness.session.getSnapshot().phase).toBe('ready');
  });

  it('shows an unsupported decision without pretending', async () => {
    const harness = createHarness({
      inspectionResult: inspection({
        kind: 'page',
        mime: {
          mimeType: 'text/html',
          kind: 'page',
          extension: null,
          playlistFormat: null,
          source: 'header',
          warnings: [],
        },
        playback: { supported: false, confidence: 'no', reason: 'page' },
      }),
    });
    await harness.session.inspect('https://example.com/watch');
    const state = harness.session.getSnapshot();
    expect(state.phase).toBe('unsupported');
    expect(state.prepared).toBeNull();
    expect(harness.requests).toHaveLength(0);
  });

  it('keeps preview-only sources previewable but not downloadable', async () => {
    const harness = createHarness({
      inspectionResult: inspection({ accessible: false, contentLength: null }),
    });
    await harness.session.inspect('https://cdn.example.com/clip.mp4');
    const state = harness.session.getSnapshot();
    expect(state.phase).toBe('preview-ready');
    expect(state.decision?.mode).toBe('preview-only');
    await harness.session.startPreparation();
    expect(harness.requests).toHaveLength(0);
  });

  it('converts inspection failures into a retryable error state', async () => {
    const { AppError } = await import('@/shared/lib/errors');
    const harness = createHarness({
      inspectionResult: new AppError('invalid-url', 'Not valid.'),
    });
    await harness.session.inspect('nope');
    const state = harness.session.getSnapshot();
    expect(state.phase).toBe('failed');
    expect(state.error?.code).toBe('invalid-url');
    expect(state.inspection).toBeNull();
  });

  it('keeps the inspection after a preparation failure so the user can retry', async () => {
    const harness = createHarness({ prepareError: new Error('storage exploded') });
    await harness.session.inspect('https://cdn.example.com/clip.mp4');
    const state = harness.session.getSnapshot();
    expect(state.phase).toBe('failed');
    expect(state.inspection).not.toBeNull();
    expect(state.error).not.toBeNull();
  });

  it('releases the prepared asset on reset and cancel', async () => {
    const harness = createHarness();
    await harness.session.inspect('https://cdn.example.com/clip.mp4');
    expect(harness.session.hasPreparedAsset).toBe(true);

    await harness.session.reset();
    expect(harness.session.getSnapshot().phase).toBe('idle');
    expect(harness.session.hasPreparedAsset).toBe(false);
  });

  it('cancels an in-flight preparation', async () => {
    const harness = createHarness();
    harness.settings.update({ autoPrepare: false });
    await harness.session.inspect('https://cdn.example.com/clip.mp4');
    expect(harness.session.getSnapshot().phase).toBe('preview-ready');
    // Replace the orchestrator's start with a promise that waits for abort.
    const slowSession = harness.session as unknown as {
      deps: {
        orchestrator: {
          start: (request: DownloadRequest) => Promise<DownloadResult>;
        };
      };
    };
    const started = vi.fn();
    slowSession.deps.orchestrator.start = (request) => {
      started();
      return new Promise((_resolve, reject) => {
        request.signal.addEventListener('abort', () => {
          reject(new Error('cancelled'));
        });
      });
    };

    const promise = harness.session.startPreparation();
    await vi.waitFor(() => expect(started).toHaveBeenCalled());
    await harness.session.cancel();
    await promise;

    expect(harness.session.getSnapshot().phase).toBe('cancelled');
  });

  it('validates redirect targets before accepting bytes', async () => {
    const harness = createHarness();
    await harness.session.inspect('https://cdn.example.com/clip.mp4');
    const request = harness.requests[0];
    expect(request).toBeDefined();
    expect(() => request?.assertFinalUrl('http://169.254.169.254/latest/meta-data/')).toThrow(
      /blocked destination/i,
    );
    expect(() => request?.assertFinalUrl('https://cdn.example.com/other.mp4')).not.toThrow();
  });

  it('skips history recording when the setting is disabled', async () => {
    const harness = createHarness();
    harness.settings.update({ recordHistory: false });
    await harness.session.inspect('https://cdn.example.com/clip.mp4');
    await harness.session.download();
    expect(harness.history.recordCompleted).not.toHaveBeenCalled();
  });

  it('disposes cleanly and drops the prepared file', async () => {
    const harness = createHarness();
    await harness.session.inspect('https://cdn.example.com/clip.mp4');
    await harness.session.dispose();
    expect(harness.session.hasPreparedAsset).toBe(false);
    expect(harness.session.getSnapshot().phase).toBe('ready');
  });

  it('renders an Instagram post with its readable media and downloads one item', async () => {
    const harness = createHarness({
      instagramResult: instagramInspection({
        status: 'ok',
        items: [
          {
            asset: {
              id: 'video-1',
              role: 'video',
              url: 'https://cdn.example.com/clip.mp4',
              thumbnailUrl: 'https://cdn.example.com/poster.jpg',
              width: 1080,
              height: 1920,
              title: null,
            },
            inspection: inspection(),
            error: null,
          },
        ],
      }),
    });

    await harness.session.inspect('https://www.instagram.com/reel/DgvENhohMuK/');
    const ready = harness.session.getSnapshot();
    expect(ready.phase).toBe('preview-ready');
    expect(ready.instagram?.target.shortcode).toBe('DgvENhohMuK');
    expect(ready.instagramAssetId).toBeNull();
    expect(ready.inspection?.finalUrl).toBe('https://cdn.example.com/clip.mp4');
    expect(harness.requests).toHaveLength(0);

    await harness.session.downloadInstagramAsset('video-1');
    const completed = harness.session.getSnapshot();
    expect(harness.requests).toHaveLength(1);
    expect(harness.requests[0]?.source.url).toBe('https://cdn.example.com/clip.mp4');
    expect(completed.instagramAssetId).toBe('video-1');
    expect(completed.phase).toBe('completed');
    expect(harness.delivery.deliver).toHaveBeenCalledTimes(1);
  });

  it('shows a blocked Instagram post without inventing an error or download control', async () => {
    const harness = createHarness({
      instagramResult: instagramInspection({
        status: 'cors-blocked',
        reason:
          'Instagram served the post page without Access-Control-Allow-Origin, so the browser cannot read it.',
        thumbnailUrl: null,
      }),
    });

    await harness.session.inspect('https://www.instagram.com/reel/DgvENhohMuK/');
    const state = harness.session.getSnapshot();
    expect(state.phase).toBe('unsupported');
    expect(state.instagram?.status).toBe('cors-blocked');
    expect(state.inspection).toBeNull();
    expect(state.error).toBeNull();
    expect(harness.requests).toHaveLength(0);
  });

  it('refuses to prepare an Instagram item that the CDN blocked', async () => {
    const harness = createHarness({
      instagramResult: instagramInspection({
        status: 'blocked-assets',
        items: [
          {
            asset: {
              id: 'video-1',
              role: 'video',
              url: 'https://cdn.example.com/clip.mp4',
              thumbnailUrl: null,
              width: null,
              height: null,
              title: null,
            },
            inspection: null,
            error: {
              code: 'cors-blocked',
              title: 'Blocked by CORS',
              message: 'The CDN refused this origin.',
              retryable: false,
            },
          },
        ],
      }),
    });

    await harness.session.inspect('https://www.instagram.com/reel/DgvENhohMuK/');
    await harness.session.downloadInstagramAsset('video-1');

    expect(harness.requests).toHaveLength(0);
    expect(harness.session.getSnapshot().instagram?.status).toBe('blocked-assets');
  });
});

function instagramInspection(overrides: Partial<InstagramInspection> = {}): InstagramInspection {
  return {
    target: {
      pageUrl: 'https://www.instagram.com/reel/DgvENhohMuK/',
      embedUrl: 'https://www.instagram.com/reel/DgvENhohMuK/embed/',
      shortcode: 'DgvENhohMuK',
      contentType: 'reel',
      username: null,
    },
    contentType: 'reel',
    status: 'ok',
    source: 'page',
    title: 'Instagram reel',
    caption: 'Caption',
    thumbnailUrl: 'https://cdn.example.com/poster.jpg',
    items: [],
    reason: null,
    warnings: [],
    inspectedAt: 0,
    ...overrides,
  };
}
