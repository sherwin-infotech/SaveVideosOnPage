import { describe, expect, it, vi } from 'vitest';
import { HttpInstagramAdapter } from '@/engines/instagram/adapter';
import { parseInstagramUrl } from '@/engines/instagram/url';
import { AppError } from '@/shared/lib/errors';
import { systemClock } from '@/shared/lib/async';
import type { MediaInspection, MediaInspector } from '@/engines/inspection/types';

const POLICY = { allowHttpHosts: [] };
const TARGET = parseInstagramUrl('https://www.instagram.com/reel/DgvENhohMuK/');
if (!TARGET) throw new Error('Fixture URL must parse');

const VIDEO_URL =
  'https://instagram.fhyd14-3.fna.fbcdn.net/v/t50/clip.mp4?bytestart=0&byteend=100';
const IMAGE_URL = 'https://scontent.cdninstagram.com/v/t51/thumb.jpg?oe=123';

function inspection(url: string, overrides: Partial<MediaInspection> = {}): MediaInspection {
  const video = url.endsWith('.mp4') || url.includes('.mp4?');
  return {
    requestedUrl: url,
    finalUrl: url,
    host: new URL(url).host,
    platform: {
      id: 'instagram',
      label: 'Instagram',
      isKnownPlatform: true,
      requiresExtraction: true,
      note: null,
    },
    mime: {
      mimeType: video ? 'video/mp4' : 'image/jpeg',
      kind: video ? 'video' : 'image',
      extension: video ? 'mp4' : 'jpg',
      playlistFormat: null,
      source: 'header',
      warnings: [],
    },
    kind: video ? 'video' : 'image',
    playlistFormat: null,
    accessible: true,
    contentLength: 1024,
    rangeSupport: 'supported',
    acceptRanges: true,
    fileName: video ? 'clip.mp4' : 'thumb.jpg',
    contentDisposition: null,
    etag: null,
    lastModified: null,
    playback: { supported: video, confidence: 'probably', reason: null },
    responseStatus: 200,
    warnings: [],
    inspectedAt: 0,
    ...overrides,
  };
}

function pageHtml(extra = ''): string {
  return `<!doctype html><html><head>
    <meta property="og:title" content="Instagram reel" />
    <meta property="og:description" content="Caption text" />
    <meta property="og:image" content="${IMAGE_URL.replace(/&/g, '&amp;')}" />
    <meta property="og:video" content="${VIDEO_URL.replace(/&/g, '&amp;')}" />
  </head><body>${extra}</body></html>`;
}

function response(body: string, init: { status?: number } = {}): Response {
  return new Response(body, {
    status: init.status ?? 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

function createAdapter(options: {
  fetchImpl: typeof fetch;
  inspector: MediaInspector;
  timeoutMs?: number;
}) {
  return new HttpInstagramAdapter({
    inspector: options.inspector,
    policy: POLICY,
    timeoutMs: options.timeoutMs ?? 1_000,
    clock: systemClock,
    fetchImpl: options.fetchImpl,
  });
}

const accessibleInspector: MediaInspector = {
  async inspect(url) {
    return inspection(url);
  },
};

describe('HttpInstagramAdapter', () => {
  it('lists readable video and poster when Instagram permits the page read', async () => {
    const fetchImpl = vi.fn(async () => response(pageHtml())) as unknown as typeof fetch;
    const adapter = createAdapter({ fetchImpl, inspector: accessibleInspector });

    const result = await adapter.inspect(TARGET);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('ok');
    expect(result.source).toBe('page');
    expect(result.title).toBe('Instagram reel');
    expect(result.caption).toBe('Caption text');
    expect(result.thumbnailUrl).toBe(IMAGE_URL);
    expect(result.items.map((item) => item.asset.role)).toEqual(['video', 'image']);
    expect(result.items.every((item) => item.inspection?.accessible === true)).toBe(true);
    expect(result.warnings.join(' ')).toContain('signed and can expire');
  });

  it('reports a CORS block honestly instead of guessing media URLs', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    const adapter = createAdapter({ fetchImpl, inspector: accessibleInspector });

    const result = await adapter.inspect(TARGET);

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(result.status).toBe('cors-blocked');
    expect(result.items).toEqual([]);
    expect(result.thumbnailUrl).toBeNull();
    expect(result.reason).toContain('Access-Control-Allow-Origin');
    expect(result.reason).toContain('will not proxy');
  });

  it('detects a login wall without attempting to sign in', async () => {
    const fetchImpl = vi.fn(async () =>
      response('<html><body><a href="/accounts/login/">Log in</a></body></html>'),
    ) as unknown as typeof fetch;
    const adapter = createAdapter({ fetchImpl, inspector: accessibleInspector });

    const result = await adapter.inspect(TARGET);

    expect(result.status).toBe('login-required');
    expect(result.reason).toContain('does not sign in');
  });

  it('reports deleted or private posts as not found', async () => {
    const fetchImpl = vi.fn(async () => response('Not found', { status: 404 })) as unknown as typeof fetch;
    const adapter = createAdapter({ fetchImpl, inspector: accessibleInspector });

    const result = await adapter.inspect(TARGET);

    expect(result.status).toBe('not-found');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('reports rate limiting without rotating identity or proxying', async () => {
    const fetchImpl = vi.fn(async () => response('Too many', { status: 429 })) as unknown as typeof fetch;
    const adapter = createAdapter({ fetchImpl, inspector: accessibleInspector });

    const result = await adapter.inspect(TARGET);

    expect(result.status).toBe('rate-limited');
    expect(result.reason).toContain('rate-limited');
  });

  it('rejects non-HTML responses and empty documents', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
    ) as unknown as typeof fetch;
    const adapter = createAdapter({ fetchImpl, inspector: accessibleInspector });

    const result = await adapter.inspect(TARGET);

    expect(result.status).toBe('invalid-response');
    expect(result.source).toBe('embed');
    expect(result.reason).toContain('application/json');
  });

  it('marks the post partial when the poster is readable but the video CDN is not', async () => {
    const fetchImpl = vi.fn(async () => response(pageHtml())) as unknown as typeof fetch;
    const inspector: MediaInspector = {
      async inspect(url) {
        if (url.includes('.mp4')) {
          throw new AppError('cors-blocked', 'The video CDN refused this origin.');
        }
        return inspection(url);
      },
    };
    const adapter = createAdapter({ fetchImpl, inspector });

    const result = await adapter.inspect(TARGET);

    expect(result.status).toBe('partial');
    expect(result.items[0]?.inspection).toBeNull();
    expect(result.items[0]?.error?.code).toBe('cors-blocked');
    expect(result.items[1]?.inspection?.accessible).toBe(true);
    expect(result.reason).toContain('1 of 2');
  });

  it('marks the page blocked-assets when every discovered URL is unreadable', async () => {
    const fetchImpl = vi.fn(async () => response(pageHtml())) as unknown as typeof fetch;
    const inspector: MediaInspector = {
      async inspect() {
        throw new AppError('cors-blocked', 'No Access-Control-Allow-Origin.');
      },
    };
    const adapter = createAdapter({ fetchImpl, inspector });

    const result = await adapter.inspect(TARGET);

    expect(result.status).toBe('blocked-assets');
    expect(result.thumbnailUrl).toBe(IMAGE_URL);
    expect(result.items).toHaveLength(2);
    expect(result.reason).toContain('refused cross-origin reads');
  });

  it('stops promptly when the caller cancels inspection', async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    ) as unknown as typeof fetch;
    const adapter = createAdapter({ fetchImpl, inspector: accessibleInspector });

    const pending = adapter.inspect(TARGET, { signal: controller.signal });
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});
