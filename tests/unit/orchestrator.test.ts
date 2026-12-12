import { describe, expect, it, vi } from 'vitest';
import { StreamingDownloadOrchestrator } from '@/engines/download/orchestrator';
import type {
  DirectFetcher,
  DownloadRequest,
  FetchedResponse,
} from '@/engines/download/types';
import { MemoryStorageAdapter } from '@/engines/storage/memory-storage';
import type { StorageAdapter } from '@/engines/storage/types';
import type { Scheduler } from '@/shared/lib/async';

const RETRY = {
  maxAttempts: 3,
  baseDelayMs: 0,
  maxDelayMs: 0,
  jitterRatio: 0,
};

const instantScheduler: Scheduler = {
  async sleep() {
    // Retries run immediately in tests.
  },
};

interface StreamStep {
  readonly chunks?: readonly Uint8Array[];
  readonly failWith?: unknown;
  readonly hang?: boolean;
}

function makeStream(steps: readonly StreamStep[]): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const step = steps[index];
      index += 1;
      if (!step) {
        controller.close();
        return;
      }
      if (step.hang) {
        await new Promise(() => {});
        return;
      }
      for (const chunk of step.chunks ?? []) controller.enqueue(chunk);
      if (step.failWith) controller.error(step.failWith);
      else controller.close();
    },
  });
}

function fetched(input: {
  readonly body?: ReadableStream<Uint8Array>;
  readonly status?: number;
  readonly total?: number | null;
  readonly contentLength?: number | null;
  readonly url?: string;
}): FetchedResponse {
  return {
    response: {
      url: input.url ?? 'https://cdn.example.com/clip.mp4',
      body: input.body ?? null,
      status: input.status ?? 200,
      headers: new Headers(),
    } as unknown as Response,
    isPartial: (input.status ?? 200) === 206,
    totalBytes: input.total === undefined ? null : input.total,
    contentLength: input.contentLength === undefined ? null : input.contentLength,
  };
}

class ScriptedFetcher implements DirectFetcher {
  readonly calls: Array<{ readonly url: string; readonly rangeStart?: number }> = [];
  private readonly steps: Array<() => FetchedResponse>;

  constructor(steps: Array<() => FetchedResponse>) {
    this.steps = steps;
  }

  async open(input: {
    readonly url: string;
    readonly signal: AbortSignal;
    readonly rangeStart?: number;
  }): Promise<FetchedResponse> {
    this.calls.push({
      url: input.url,
      ...(input.rangeStart === undefined ? {} : { rangeStart: input.rangeStart }),
    });
    const next = this.steps.shift();
    if (!next) throw new Error('No scripted response left.');
    return next();
  }
}

function createRequest(
  overrides: Partial<DownloadRequest> = {},
): DownloadRequest {
  return {
    source: {
      url: 'https://cdn.example.com/clip.mp4',
      fileName: 'clip.mp4',
      mimeType: 'video/mp4',
      expectedBytes: null,
      acceptRanges: false,
    },
    storage: new MemoryStorageAdapter({ limitBytes: 1024 * 1024 }),
    signal: new AbortController().signal,
    maxBytes: 1024 * 1024,
    retryPolicy: RETRY,
    assertFinalUrl: () => {},
    ...overrides,
  };
}

function bytes(...values: number[]): Uint8Array {
  return new Uint8Array(values);
}

function makeOrchestrator(fetcher: DirectFetcher) {
  return new StreamingDownloadOrchestrator({
    fetcher,
    scheduler: instantScheduler,
    progressIntervalMs: 0,
  });
}

describe('StreamingDownloadOrchestrator', () => {
  it('streams to storage and reports only real progress', async () => {
    const fetcher = new ScriptedFetcher([
      () =>
        fetched({
          body: makeStream([{ chunks: [bytes(1, 2), bytes(3, 4)] }]),
          total: 4,
          contentLength: 4,
        }),
    ]);
    const progress: Array<{ received: number; percent: number | null }> = [];

    const result = await makeOrchestrator(fetcher).start(
      createRequest({
        source: {
          url: 'https://cdn.example.com/clip.mp4',
          fileName: 'clip.mp4',
          mimeType: 'video/mp4',
          expectedBytes: 4,
          acceptRanges: true,
        },
        hooks: {
          onProgress: (value) =>
            progress.push({ received: value.receivedBytes, percent: value.percent }),
        },
      }),
    );

    expect(result.bytesWritten).toBe(4);
    expect(result.totalBytes).toBe(4);
    expect(result.asset.storageKind).toBe('memory');
    expect(progress.at(-1)).toEqual({ received: 4, percent: 100 });
    expect(progress.every((entry) => entry.received <= 4)).toBe(true);

    const file = await result.asset.getFile();
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes(1, 2, 3, 4));
  });

  it('never invents a percentage when the total size is unknown', async () => {
    const fetcher = new ScriptedFetcher([
      () => fetched({ body: makeStream([{ chunks: [bytes(9, 8, 7)] }]) }),
    ]);
    let lastPercent: number | null = 0;

    const result = await makeOrchestrator(fetcher).start(
      createRequest({
        hooks: {
          onProgress: (value) => {
            lastPercent = value.percent;
          },
        },
      }),
    );

    expect(result.bytesWritten).toBe(3);
    expect(result.totalBytes).toBeNull();
    expect(lastPercent).toBeNull();
  });

  it('resumes with a range request after an interrupted stream', async () => {
    const fetcher = new ScriptedFetcher([
      () =>
        fetched({
          body: makeStream([
            { chunks: [bytes(1, 2)] },
            { failWith: new TypeError('connection reset') },
          ]),
          total: 4,
          contentLength: 4,
        }),
      () =>
        fetched({
          status: 206,
          body: makeStream([{ chunks: [bytes(3, 4)] }]),
          total: 4,
          contentLength: 2,
        }),
    ]);

    const result = await makeOrchestrator(fetcher).start(
      createRequest({
        source: {
          url: 'https://cdn.example.com/clip.mp4',
          fileName: 'clip.mp4',
          mimeType: 'video/mp4',
          expectedBytes: 4,
          acceptRanges: true,
        },
      }),
    );

    expect(fetcher.calls).toHaveLength(2);
    expect(fetcher.calls[0]?.rangeStart).toBeUndefined();
    expect(fetcher.calls[1]?.rangeStart).toBe(2);
    expect(result.resumed).toBe(true);
    expect(result.bytesWritten).toBe(4);
    const file = await result.asset.getFile();
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes(1, 2, 3, 4));
  });

  it('restarts cleanly when the server has no range support', async () => {
    const fetcher = new ScriptedFetcher([
      () =>
        fetched({
          body: makeStream([
            { chunks: [bytes(1, 2)] },
            { failWith: new TypeError('connection reset') },
          ]),
          total: 4,
          contentLength: 4,
        }),
      () =>
        fetched({
          body: makeStream([{ chunks: [bytes(5, 6, 7, 8)] }]),
          total: 4,
          contentLength: 4,
        }),
    ]);

    const result = await makeOrchestrator(fetcher).start(
      createRequest({
        source: {
          url: 'https://cdn.example.com/clip.mp4',
          fileName: 'clip.mp4',
          mimeType: 'video/mp4',
          expectedBytes: 4,
          acceptRanges: false,
        },
      }),
    );

    expect(fetcher.calls[1]?.rangeStart).toBeUndefined();
    expect(result.bytesWritten).toBe(4);
    expect(result.warnings.join(' ')).toContain('does not support');
    const file = await result.asset.getFile();
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes(5, 6, 7, 8));
  });

  it('rejects a declared size above the configured limit before fetching', async () => {
    const fetcher = new ScriptedFetcher([]);
    await expect(
      makeOrchestrator(fetcher).start(
        createRequest({
          maxBytes: 10,
          source: {
            url: 'https://cdn.example.com/clip.mp4',
            fileName: 'clip.mp4',
            mimeType: 'video/mp4',
            expectedBytes: 11,
            acceptRanges: true,
          },
        }),
      ),
    ).rejects.toMatchObject({ code: 'size-limit' });
    expect(fetcher.calls).toHaveLength(0);
  });

  it('stops when the response exceeds the limit mid-stream', async () => {
    const storage = new MemoryStorageAdapter({ limitBytes: 1024 });
    const fetcher = new ScriptedFetcher([
      () =>
        fetched({
          body: makeStream([{ chunks: [bytes(1, 2, 3)] }]),
          total: 3,
          contentLength: 3,
        }),
    ]);

    await expect(
      makeOrchestrator(fetcher).start(
        createRequest({ storage, maxBytes: 2 }),
      ),
    ).rejects.toMatchObject({ code: 'size-limit' });
    expect(await storage.list()).toHaveLength(0);
  });

  it('refuses a short body as an integrity failure and removes partial data', async () => {
    const storage = new MemoryStorageAdapter({ limitBytes: 1024 });
    const fetcher = new ScriptedFetcher([
      () =>
        fetched({
          body: makeStream([{ chunks: [bytes(1, 2, 3, 4, 5)] }]),
          total: 10,
          contentLength: 10,
        }),
    ]);

    await expect(
      makeOrchestrator(fetcher).start(
        createRequest({ storage, retryPolicy: { ...RETRY, maxAttempts: 1 } }),
      ),
    ).rejects.toMatchObject({ code: 'integrity' });
    expect(await storage.list()).toHaveLength(0);
  });

  it('revalidates the final URL before consuming bytes', async () => {
    const storage = new MemoryStorageAdapter({ limitBytes: 1024 });
    const fetcher = new ScriptedFetcher([
      () =>
        fetched({
          url: 'http://127.0.0.1/internal',
          body: makeStream([{ chunks: [bytes(1)] }]),
          total: 1,
          contentLength: 1,
        }),
    ]);

    await expect(
      makeOrchestrator(fetcher).start(
        createRequest({
          storage,
          assertFinalUrl: () => {
            throw new Error('blocked');
          },
        }),
      ),
    ).rejects.toBeDefined();
    expect(await storage.list()).toHaveLength(0);
  });

  it('honours cancellation before any request', async () => {
    const fetcher = new ScriptedFetcher([]);
    const controller = new AbortController();
    controller.abort();

    await expect(
      makeOrchestrator(fetcher).start(createRequest({ signal: controller.signal })),
    ).rejects.toMatchObject({ code: 'cancelled' });
    expect(fetcher.calls).toHaveLength(0);
  });

  it('cancels an in-flight stream and deletes the partial file', async () => {
    const storage = new MemoryStorageAdapter({ limitBytes: 1024 });
    const controller = new AbortController();
    let firstChunkSeen: () => void = () => {};
    const seen = new Promise<void>((resolve) => {
      firstChunkSeen = resolve;
    });
    const fetcher = new ScriptedFetcher([
      () =>
        fetched({
          body: new ReadableStream<Uint8Array>({
            start(controllerStream) {
              controllerStream.enqueue(bytes(1, 2));
              firstChunkSeen();
            },
            async pull() {
              await new Promise(() => {});
            },
          }),
          total: 100,
          contentLength: 100,
        }),
    ]);

    const promise = makeOrchestrator(fetcher).start(
      createRequest({
        storage,
        signal: controller.signal,
        hooks: { onProgress: () => controller.abort() },
      }),
    );
    await seen;
    await expect(promise).rejects.toMatchObject({ code: 'cancelled' });
    expect(await storage.list()).toHaveLength(0);
  });

  it('recovers when the server ignores a resume request', async () => {
    const fetcher = new ScriptedFetcher([
      () =>
        fetched({
          body: makeStream([
            { chunks: [bytes(1, 2)] },
            { failWith: new TypeError('reset') },
          ]),
          total: 4,
          contentLength: 4,
        }),
      () =>
        fetched({
          body: makeStream([{ chunks: [bytes(9, 9, 9, 9)] }]),
          total: 4,
          contentLength: 4,
        }),
      () =>
        fetched({
          body: makeStream([{ chunks: [bytes(3, 4, 5, 6)] }]),
          total: 4,
          contentLength: 4,
        }),
    ]);

    const result = await makeOrchestrator(fetcher).start(
      createRequest({
        source: {
          url: 'https://cdn.example.com/clip.mp4',
          fileName: 'clip.mp4',
          mimeType: 'video/mp4',
          expectedBytes: 4,
          acceptRanges: true,
        },
      }),
    );

    expect(fetcher.calls.map((call) => call.rangeStart)).toEqual([undefined, 2, undefined]);
    const file = await result.asset.getFile();
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes(3, 4, 5, 6));
  });

  it('surfaces storage quota failures and keeps no asset', async () => {
    const storage = new MemoryStorageAdapter({ limitBytes: 2 });
    const fetcher = new ScriptedFetcher([
      () =>
        fetched({
          body: makeStream([{ chunks: [bytes(1, 2, 3)] }]),
          total: 3,
          contentLength: 3,
        }),
    ]);

    await expect(
      makeOrchestrator(fetcher).start(createRequest({ storage })),
    ).rejects.toMatchObject({ code: 'storage-quota' });
    expect(await storage.list()).toHaveLength(0);
  });

  it('fails with retry-exhausted after repeated connection errors', async () => {
    const fetcher = new ScriptedFetcher([
      () => {
        throw new TypeError('offline');
      },
      () => {
        throw new TypeError('offline');
      },
      () => {
        throw new TypeError('offline');
      },
    ]);

    await expect(
      makeOrchestrator(fetcher).start(createRequest()),
    ).rejects.toMatchObject({ code: 'retry-exhausted' });
    expect(fetcher.calls).toHaveLength(3);
  });

  it('detects a stored-size mismatch and discards the asset', async () => {
    const base = new MemoryStorageAdapter({ limitBytes: 1024 });
    const liar: StorageAdapter = {
      kind: 'memory',
      isAvailable: () => base.isAvailable(),
      begin: async (source) => {
        const session = await base.begin(source);
        return {
          id: session.id,
          get bytesWritten() {
            return session.bytesWritten;
          },
          write: (chunk) => session.write(chunk),
          abort: () => session.abort(),
          close: async () => {
            const asset = await session.close();
            return { ...asset, size: asset.size + 5 };
          },
        };
      },
      get: (id) => base.get(id),
      delete: (id) => base.delete(id),
      list: () => base.list(),
      usage: () => base.usage(),
      clear: () => base.clear(),
    };
    const fetcher = new ScriptedFetcher([
      () =>
        fetched({
          body: makeStream([{ chunks: [bytes(1, 2)] }]),
          total: 2,
          contentLength: 2,
        }),
    ]);

    await expect(
      makeOrchestrator(fetcher).start(createRequest({ storage: liar })),
    ).rejects.toMatchObject({ code: 'integrity' });
    expect(await base.list()).toHaveLength(0);
  });

  it('emits notices when waiting between attempts', async () => {
    const notice = vi.fn();
    const fetcher = new ScriptedFetcher([
      () => {
        throw new TypeError('offline');
      },
      () =>
        fetched({
          body: makeStream([{ chunks: [bytes(1)] }]),
          total: 1,
          contentLength: 1,
        }),
    ]);

    await makeOrchestrator(fetcher).start(
      createRequest({ hooks: { onNotice: notice } }),
    );
    expect(notice).toHaveBeenCalledWith(expect.stringContaining('Retrying in'));
  });
});
