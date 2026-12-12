import { describe, expect, it, vi } from 'vitest';
import { HttpMediaInspector } from '@/engines/inspection/inspector';
import { systemClock } from '@/shared/lib/async';
import { AppError } from '@/shared/lib/errors';

const POLICY = { allowHttpHosts: [] };

interface FakeResponseInit {
  readonly status?: number;
  readonly url: string;
  readonly headers?: Record<string, string>;
  readonly body?: ReadableStream<Uint8Array> | null;
  readonly type?: ResponseType;
}

function fakeResponse(init: FakeResponseInit): Response {
  return {
    ok: (init.status ?? 200) >= 200 && (init.status ?? 200) < 300,
    status: init.status ?? 200,
    statusText: '',
    url: init.url,
    type: init.type ?? 'cors',
    headers: new Headers(init.headers),
    body: init.body ?? null,
  } as unknown as Response;
}

function createInspector(
  fetchImpl: typeof fetch,
  options: { timeoutMs?: number; canPlay?: (mime: string) => string } = {},
) {
  return new HttpMediaInspector({
    fetchImpl,
    policy: POLICY,
    timeoutMs: options.timeoutMs ?? 1_000,
    clock: systemClock,
    canPlayType: options.canPlay ?? (() => 'probably'),
  });
}

describe('HttpMediaInspector', () => {
  it('uses HEAD metadata when range support is advertised', async () => {
    const fetchMock = vi.fn(async () =>
      fakeResponse({
        url: 'https://cdn.example.com/clip.mp4',
        headers: {
          'content-type': 'video/mp4',
          'content-length': '2048',
          'accept-ranges': 'bytes',
          'content-disposition': 'attachment; filename="holiday clip.mp4"',
          etag: '"abc"',
        },
      }),
    );

    const inspection = await createInspector(fetchMock as unknown as typeof fetch).inspect(
      'https://cdn.example.com/clip.mp4',
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(inspection).toMatchObject({
      accessible: true,
      kind: 'video',
      contentLength: 2048,
      rangeSupport: 'supported',
      acceptRanges: true,
      fileName: 'holiday clip.mp4',
      host: 'cdn.example.com',
      etag: '"abc"',
    });
    expect(inspection.playback.supported).toBe(true);
  });

  it('falls back to a one-byte ranged GET when HEAD omits range support', async () => {
    const implementations = [
      () =>
        fakeResponse({
          url: 'https://cdn.example.com/audio',
          headers: { 'content-type': 'audio/mpeg' },
        }),
      () =>
        fakeResponse({
          status: 206,
          url: 'https://cdn.example.com/audio',
          headers: {
            'content-type': 'audio/mpeg',
            'content-range': 'bytes 0-0/4096',
            'accept-ranges': 'bytes',
          },
          body: new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new Uint8Array([0]));
              controller.close();
            },
          }),
        }),
    ];
    const fetchMock = vi.fn(async () => {
      const next = implementations.shift();
      if (!next) throw new Error('unexpected call');
      return next();
    });

    const inspection = await createInspector(fetchMock as unknown as typeof fetch).inspect(
      'https://cdn.example.com/audio',
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(inspection.contentLength).toBe(4096);
    expect(inspection.rangeSupport).toBe('supported');
    expect(inspection.fileName).toBe('audio.mp3');
  });

  it('reports unsupported range support when the probe returns a full response', async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'HEAD'
        ? fakeResponse({
            url: 'https://cdn.example.com/clip.mp4',
            headers: { 'content-type': 'video/mp4' },
          })
        : fakeResponse({
            status: 200,
            url: 'https://cdn.example.com/clip.mp4',
            headers: { 'content-type': 'video/mp4', 'content-length': '1234' },
          }),
    );

    const inspection = await createInspector(fetchMock as unknown as typeof fetch).inspect(
      'https://cdn.example.com/clip.mp4',
    );
    expect(inspection.rangeSupport).toBe('unsupported');
    expect(inspection.acceptRanges).toBe(false);
    expect(inspection.contentLength).toBe(1234);
    expect(inspection.warnings.join(' ')).toContain('does not support range requests');
  });

  it('returns a limited preview-only inspection when CORS blocks metadata', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });

    const inspection = await createInspector(fetchMock as unknown as typeof fetch, {
      canPlay: () => 'maybe',
    }).inspect('https://cdn.example.com/clip.mp4');

    expect(inspection.accessible).toBe(false);
    expect(inspection.contentLength).toBeNull();
    expect(inspection.acceptRanges).toBe(false);
    expect(inspection.playback.supported).toBe(true);
    expect(inspection.warnings.join(' ')).toContain('Preview is provided directly');
  });

  it('throws the original access error when the type cannot be previewed', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });

    await expect(
      createInspector(fetchMock as unknown as typeof fetch).inspect(
        'https://cdn.example.com/archive.bin',
      ),
    ).rejects.toMatchObject({ code: 'cors-blocked' });
  });

  it('refuses platform pages before making a network request', async () => {
    const fetchMock = vi.fn();

    await expect(
      createInspector(fetchMock as unknown as typeof fetch).inspect(
        'https://www.youtube.com/watch?v=abc',
      ),
    ).rejects.toMatchObject({ code: 'unsupported-source' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects URLs that fail the policy', async () => {
    const fetchMock = vi.fn();
    await expect(
      createInspector(fetchMock as unknown as typeof fetch).inspect(
        'http://169.254.169.254/latest/meta-data/',
      ),
    ).rejects.toMatchObject({ code: 'invalid-url' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('blocks redirects to private destinations', async () => {
    const fetchMock = vi.fn(async () =>
      fakeResponse({
        url: 'http://192.168.1.10/clip.mp4',
        headers: { 'content-type': 'video/mp4', 'accept-ranges': 'bytes' },
      }),
    );

    await expect(
      createInspector(fetchMock as unknown as typeof fetch).inspect(
        'https://cdn.example.com/clip.mp4',
      ),
    ).rejects.toMatchObject({ code: 'blocked-destination' });
  });

  it('marks HTML responses as pages with an honest warning', async () => {
    const fetchMock = vi.fn(async () =>
      fakeResponse({
        url: 'https://example.com/watch',
        headers: { 'content-type': 'text/html; charset=utf-8', 'accept-ranges': 'bytes' },
      }),
    );

    const inspection = await createInspector(fetchMock as unknown as typeof fetch).inspect(
      'https://example.com/watch',
    );
    expect(inspection.kind).toBe('page');
    expect(inspection.accessible).toBe(true);
    expect(inspection.warnings.join(' ')).toContain('HTML page');
  });

  it('times out a hanging request', async () => {
    const fetchMock = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          if (init?.signal?.aborted) {
            reject(new DOMException('aborted', 'AbortError'));
            return;
          }
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'));
          });
        }),
    );

    await expect(
      createInspector(fetchMock as unknown as typeof fetch, { timeoutMs: 5 }).inspect(
        'https://cdn.example.com/slow.bin',
      ),
    ).rejects.toMatchObject({ code: 'timeout' });
  });

  it('propagates cancellation distinctly from a timeout', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          if (init?.signal?.aborted) {
            reject(new DOMException('aborted', 'AbortError'));
            return;
          }
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'));
          });
        }),
    );
    controller.abort();

    await expect(
      createInspector(fetchMock as unknown as typeof fetch).inspect(
        'https://cdn.example.com/slow.mp4',
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('surfaces HTTP errors from the probe when HEAD fails', async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'HEAD'
        ? fakeResponse({ status: 405, url: 'https://cdn.example.com/clip.mp4' })
        : fakeResponse({ status: 403, url: 'https://cdn.example.com/clip.mp4' }),
    );

    await expect(
      createInspector(fetchMock as unknown as typeof fetch).inspect(
        'https://cdn.example.com/clip.mp4',
      ),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('keeps HEAD metadata when the probe fails', async () => {
    let call = 0;
    const fetchMock = vi.fn(async () => {
      call += 1;
      if (call === 1) {
        return fakeResponse({
          url: 'https://cdn.example.com/clip.mp4',
          headers: { 'content-type': 'video/mp4', 'content-length': '77' },
        });
      }
      throw new TypeError('probe blocked');
    });

    const inspection = await createInspector(fetchMock as unknown as typeof fetch).inspect(
      'https://cdn.example.com/clip.mp4',
    );
    expect(inspection.contentLength).toBe(77);
    expect(inspection.rangeSupport).toBe('unknown');
  });
});
