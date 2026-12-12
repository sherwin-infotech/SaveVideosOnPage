import { describe, expect, it } from 'vitest';
import {
  INITIAL_DOWNLOADER_STATE,
  canCancel,
  canDownload,
  canPrepare,
  downloaderReducer,
  isBusyPhase,
  type DownloaderState,
} from '@/features/downloader/download-session-state';
import type { MediaInspection } from '@/engines/inspection/types';
import type { AppErrorInfo } from '@/shared/lib/errors';

const inspection: MediaInspection = {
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
  contentLength: 100,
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
};

const directDecision = {
  mode: 'direct' as const,
  capabilityId: 'native-stream',
  label: 'Direct browser stream',
  canPrepare: true,
  reason: null,
  notices: [] as string[],
};

const error: AppErrorInfo = {
  code: 'network-error',
  title: 'Network request failed',
  message: 'The connection failed.',
  retryable: true,
};

function inspected(state: DownloaderState = INITIAL_DOWNLOADER_STATE, autoPrepare = false) {
  return downloaderReducer(state, {
    type: 'inspect/success',
    inspection,
    decision: directDecision,
    autoPrepare,
  });
}

describe('downloaderReducer', () => {
  it('starts from a clean workspace when inspecting', () => {
    const state = downloaderReducer(
      { ...INITIAL_DOWNLOADER_STATE, phase: 'ready', error },
      { type: 'inspect/start', url: 'https://cdn.example.com/clip.mp4' },
    );
    expect(state).toMatchObject({
      phase: 'inspecting',
      url: 'https://cdn.example.com/clip.mp4',
      error: null,
      prepared: null,
    });
  });

  it('enters preview-ready without auto prepare', () => {
    const state = inspected();
    expect(state.phase).toBe('preview-ready');
    expect(state.progress.totalBytes).toBe(100);
    expect(canPrepare(state)).toBe(true);
  });

  it('enters buffering when auto prepare is enabled', () => {
    expect(inspected(INITIAL_DOWNLOADER_STATE, true).phase).toBe('buffering');
    expect(isBusyPhase('buffering')).toBe(true);
  });

  it('maps preview-only and unsupported decisions truthfully', () => {
    const preview = downloaderReducer(INITIAL_DOWNLOADER_STATE, {
      type: 'inspect/success',
      inspection,
      decision: {
        ...directDecision,
        mode: 'preview-only',
        canPrepare: false,
        reason: 'CORS blocked',
      },
      autoPrepare: true,
    });
    expect(preview.phase).toBe('preview-ready');
    expect(preview.progress.percent).toBe(0);
    expect(canPrepare(preview)).toBe(false);

    const unsupported = downloaderReducer(INITIAL_DOWNLOADER_STATE, {
      type: 'inspect/success',
      inspection,
      decision: {
        ...directDecision,
        mode: 'unsupported',
        canPrepare: false,
        reason: 'No path',
      },
      autoPrepare: false,
    });
    expect(unsupported.phase).toBe('unsupported');
  });

  it('records inspection failure without keeping stale media', () => {
    const state = downloaderReducer(
      { ...inspected(), prepared: { assetId: 'a', fileName: 'x', mimeType: 'video/mp4', size: 1, storageKind: 'memory' } },
      { type: 'inspect/failure', error: { ...error, code: 'invalid-url' } },
    );
    expect(state.phase).toBe('failed');
    expect(state.prepared).toBeNull();
    expect(state.inspection).toBeNull();
  });

  it('tracks buffering progress and finalization', () => {
    let state = downloaderReducer(inspected(), { type: 'prepare/start' });
    expect(state.phase).toBe('buffering');

    state = downloaderReducer(state, {
      type: 'prepare/storage',
      storage: { kind: 'opfs', fellBack: false, notices: [] },
    });
    state = downloaderReducer(state, {
      type: 'prepare/progress',
      receivedBytes: 40,
      totalBytes: 100,
      percent: 40,
      rateBytesPerSecond: 1024,
      resumedFromBytes: 0,
    });
    expect(state.progress).toMatchObject({ receivedBytes: 40, percent: 40 });

    state = downloaderReducer(state, { type: 'prepare/finalizing' });
    expect(state.phase).toBe('preparing');

    state = downloaderReducer(state, {
      type: 'prepare/ready',
      prepared: {
        assetId: 'a',
        fileName: 'clip.mp4',
        mimeType: 'video/mp4',
        size: 100,
        storageKind: 'opfs',
      },
      totalBytes: 100,
    });
    expect(state.phase).toBe('ready');
    expect(state.progress.percent).toBe(100);
    expect(canDownload(state)).toBe(true);
  });

  it('ignores progress outside the buffering phases', () => {
    const state = inspected();
    const next = downloaderReducer(state, {
      type: 'prepare/progress',
      receivedBytes: 99,
      totalBytes: 100,
      percent: 99,
      rateBytesPerSecond: null,
      resumedFromBytes: 0,
    });
    expect(next).toBe(state);
  });

  it('retains the inspection after prepare failure for recovery', () => {
    const state = downloaderReducer(
      { ...inspected(), phase: 'buffering' },
      { type: 'prepare/failure', error },
    );
    expect(state.phase).toBe('failed');
    expect(state.inspection).not.toBeNull();
    expect(canPrepare(state)).toBe(true);
  });

  it('tracks delivery progress and completion', () => {
    const ready: DownloaderState = {
      ...inspected(),
      phase: 'ready',
      prepared: {
        assetId: 'a',
        fileName: 'clip.mp4',
        mimeType: 'video/mp4',
        size: 100,
        storageKind: 'opfs',
      },
    };
    let state = downloaderReducer(ready, { type: 'download/start' });
    expect(state.phase).toBe('downloading');
    state = downloaderReducer(state, {
      type: 'download/progress',
      savedBytes: 50,
      totalBytes: 100,
    });
    expect(state.delivery).toEqual({ savedBytes: 50, totalBytes: 100 });
    state = downloaderReducer(state, {
      type: 'download/success',
      method: 'file-system-access',
    });
    expect(state.phase).toBe('completed');
    expect(state.deliveryMethod).toBe('file-system-access');
    expect(state.delivery).toEqual({ savedBytes: 100, totalBytes: 100 });
  });

  it('cancels busy phases and clears pending delivery state', () => {
    const busy: DownloaderState = {
      ...inspected(INITIAL_DOWNLOADER_STATE, true),
      prepared: null,
    };
    expect(canCancel(busy)).toBe(true);
    const state = downloaderReducer(busy, { type: 'cancel' });
    expect(state.phase).toBe('cancelled');
    expect(state.storage).toBeNull();
    expect(state.delivery).toBeNull();
    expect(canCancel(state)).toBe(false);
  });

  it('resets to the initial state and dedupes notices', () => {
    let state = downloaderReducer(INITIAL_DOWNLOADER_STATE, {
      type: 'notice',
      message: 'hello',
    });
    state = downloaderReducer(state, { type: 'notice', message: 'hello' });
    expect(state.notices).toEqual(['hello']);
    expect(downloaderReducer(state, { type: 'reset' })).toEqual(INITIAL_DOWNLOADER_STATE);
  });

  it('clears recoverable errors without losing the prepared file', () => {
    const state = downloaderReducer(
      { ...inspected(), phase: 'failed', error },
      { type: 'error/clear' },
    );
    expect(state.error).toBeNull();
  });

  it('never begins preparation without a direct decision', () => {
    const preview = downloaderReducer(INITIAL_DOWNLOADER_STATE, {
      type: 'inspect/success',
      inspection,
      decision: { ...directDecision, mode: 'preview-only', canPrepare: false },
      autoPrepare: true,
    });
    expect(downloaderReducer(preview, { type: 'prepare/start' })).toBe(preview);
  });
});
