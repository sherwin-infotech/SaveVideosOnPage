import { describe, expect, it } from 'vitest';
import {
  createDefaultProcessingRegistry,
  decideProcessing,
} from '@/engines/processing/registry';
import type { MediaInspection, RangeSupport } from '@/engines/inspection/types';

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
    contentLength: 100,
    rangeSupport: 'supported' as RangeSupport,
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

const registry = createDefaultProcessingRegistry({
  webAssembly: true,
  sharedArrayBuffer: true,
  crossOriginIsolated: true,
});

describe('processing registry', () => {
  it('exposes planned adapters with honest availability', () => {
    const ids = registry.list().map((capability) => capability.id);
    expect(ids).toEqual(['native-stream', 'ffmpeg-wasm', 'hls', 'dash']);
    expect(registry.findById('ffmpeg-wasm')?.status).toBe('planned');
    expect(registry.findById('hls')?.unavailableReason).toContain('M0');
  });

  it('marks FFmpeg unavailable when WebAssembly is missing', () => {
    const noWasm = createDefaultProcessingRegistry({
      webAssembly: false,
      sharedArrayBuffer: false,
      crossOriginIsolated: false,
    });
    expect(noWasm.findById('ffmpeg-wasm')?.status).toBe('unavailable');
  });

  it('chooses direct streaming for accessible media', () => {
    const decision = decideProcessing(inspection(), registry);
    expect(decision).toMatchObject({
      mode: 'direct',
      capabilityId: 'native-stream',
      canPrepare: true,
      reason: null,
    });
  });

  it('adds a notice when media cannot be previewed but can be saved', () => {
    const decision = decideProcessing(
      inspection({ playback: { supported: false, confidence: 'no', reason: 'no codec' } }),
      registry,
    );
    expect(decision.mode).toBe('direct');
    expect(decision.notices.join(' ')).toContain('cannot preview');
  });

  it('offers preview-only when CORS blocks bytes but playback works', () => {
    const decision = decideProcessing(inspection({ accessible: false }), registry);
    expect(decision).toMatchObject({
      mode: 'preview-only',
      capabilityId: null,
      canPrepare: false,
    });
  });

  it('is unsupported when bytes are blocked and playback is unavailable', () => {
    const decision = decideProcessing(
      inspection({
        accessible: false,
        playback: { supported: false, confidence: 'no', reason: 'no' },
      }),
      registry,
    );
    expect(decision.mode).toBe('unsupported');
  });

  it('refuses HTML pages', () => {
    const decision = decideProcessing(
      inspection({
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
      registry,
    );
    expect(decision).toMatchObject({ mode: 'unsupported', canPrepare: false });
    expect(decision.reason).toContain('HTML page');
  });

  it('refuses unknown types and SVG', () => {
    const unknown = decideProcessing(inspection({ kind: 'unknown' }), registry);
    expect(unknown.mode).toBe('unsupported');

    const svg = decideProcessing(
      inspection({
        kind: 'image',
        mime: {
          mimeType: 'image/svg+xml',
          kind: 'image',
          extension: 'svg',
          playlistFormat: null,
          source: 'header',
          warnings: [],
        },
      }),
      registry,
    );
    expect(svg.reason).toContain('active content');
  });

  it('never assembles playlists in M0', () => {
    const hls = decideProcessing(
      inspection({
        kind: 'playlist',
        playlistFormat: 'hls',
        mime: {
          mimeType: 'application/vnd.apple.mpegurl',
          kind: 'playlist',
          extension: 'm3u8',
          playlistFormat: 'hls',
          source: 'header',
          warnings: [],
        },
      }),
      registry,
    );
    expect(hls).toMatchObject({ mode: 'preview-only', canPrepare: false });
    expect(hls.reason).toContain('later milestone');

    const unsupportedDash = decideProcessing(
      inspection({
        kind: 'playlist',
        playlistFormat: 'dash',
        playback: { supported: false, confidence: 'no', reason: 'no' },
      }),
      registry,
    );
    expect(unsupportedDash.mode).toBe('unsupported');
  });
});
