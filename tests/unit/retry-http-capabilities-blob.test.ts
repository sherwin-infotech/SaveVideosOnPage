import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_RETRY_POLICY,
  computeRetryDelay,
  isRetryableFailure,
} from '@/engines/download/retry';
import { createHttpError, parseContentLength, parseContentRangeTotal } from '@/shared/lib/http';
import { AppError } from '@/shared/lib/errors';
import { detectBrowserCapabilities, describeCapabilities } from '@/platform/browser-capabilities';
import { BlobUrlRegistry, type TimerApi } from '@/engines/playback/blob-url-registry';
import { CancellationManager } from '@/engines/download/cancellation';

describe('retry policy', () => {
  const policy = { ...DEFAULT_RETRY_POLICY, jitterRatio: 0 };

  it('uses exponential backoff and respects the maximum delay', () => {
    expect(computeRetryDelay(1, policy)).toBe(500);
    expect(computeRetryDelay(2, policy)).toBe(1_000);
    expect(computeRetryDelay(3, policy)).toBe(2_000);
    expect(computeRetryDelay(20, policy)).toBe(8_000);
  });

  it('applies bounded jitter around the exponential delay', () => {
    const jittered = { ...DEFAULT_RETRY_POLICY, jitterRatio: 0.5 };
    const low = computeRetryDelay(1, jittered, () => 0);
    const mid = computeRetryDelay(1, jittered, () => 0.5);
    const high = computeRetryDelay(1, jittered, () => 1);
    expect(low).toBe(250);
    expect(mid).toBe(500);
    expect(high).toBe(750);
  });

  it('only retries transient, explicitly retryable errors', () => {
    expect(isRetryableFailure(new AppError('network-error', 'x', { retryable: true }))).toBe(true);
    expect(isRetryableFailure(new AppError('cancelled', 'x'))).toBe(false);
    expect(isRetryableFailure(new AppError('size-limit', 'x'))).toBe(false);
    expect(isRetryableFailure(new DOMException('abort', 'AbortError'))).toBe(false);
    expect(isRetryableFailure(new TypeError('random'))).toBe(false);
  });
});

describe('HTTP helpers', () => {
  it('creates actionable HTTP errors with retry semantics', () => {
    expect(createHttpError(404)).toMatchObject({ code: 'http-error', retryable: false });
    expect(createHttpError(403).hint).toContain('authentication');
    expect(createHttpError(429).retryable).toBe(true);
    expect(createHttpError(503).retryable).toBe(true);
    expect(createHttpError(408).retryable).toBe(true);
    expect(createHttpError(400).retryable).toBe(false);
  });

  it('parses Content-Length defensively', () => {
    expect(parseContentLength('1234')).toBe(1234);
    expect(parseContentLength('1234, 5678')).toBe(1234);
    expect(parseContentLength('')).toBeNull();
    expect(parseContentLength('-1')).toBeNull();
    expect(parseContentLength('1e3')).toBeNull();
    expect(parseContentLength(null)).toBeNull();
  });

  it('parses total size from Content-Range', () => {
    expect(parseContentRangeTotal('bytes 0-0/4096')).toBe(4096);
    expect(parseContentRangeTotal('bytes 0-99/*')).toBeNull();
    expect(parseContentRangeTotal('invalid')).toBeNull();
    expect(parseContentRangeTotal(null)).toBeNull();
  });
});

describe('browser capabilities', () => {
  it('detects available features defensively', () => {
    const canPlay = vi.fn((type: string) => (type === 'video/mp4' ? 'probably' : ''));
    const caps = detectBrowserCapabilities({
      isSecureContext: true,
      indexedDB: {},
      WebAssembly: {},
      SharedArrayBuffer: {},
      crossOriginIsolated: true,
      ReadableStream: class {},
      Response: { prototype: { body: null } },
      showSaveFilePicker: () => {},
      navigator: {
        storage: {
          estimate: () => {},
          persist: () => {},
          persisted: () => {},
          getDirectory: () => {},
        },
        clipboard: { readText: () => {} },
      },
      document: {
        createElement: () => ({ canPlayType: canPlay }),
      },
    });

    expect(caps).toMatchObject({
      secureContext: true,
      responseStreaming: true,
      opfs: true,
      indexedDb: true,
      storageEstimate: true,
      persistentStorage: true,
      fileSystemAccess: true,
      saveFilePicker: true,
      clipboardRead: true,
      webAssembly: true,
      sharedArrayBuffer: true,
      crossOriginIsolated: true,
    });
    expect(caps.canPlayType('video/mp4')).toBe('probably');
  });

  it('degrades safely in an empty environment', () => {
    const caps = detectBrowserCapabilities({});
    expect(caps.secureContext).toBe(false);
    expect(caps.opfs).toBe(false);
    expect(caps.indexedDb).toBe(false);
    expect(caps.canPlayType('video/mp4')).toBe('');
  });

  it('describes every capability with a truthful reason', () => {
    const caps = detectBrowserCapabilities({});
    const checks = describeCapabilities(caps);
    expect(checks.map((check) => check.id)).toEqual([
      'streams',
      'opfs',
      'idb',
      'fsa',
      'quota',
      'clipboard',
    ]);
    for (const check of checks) {
      expect(check.detail.length).toBeGreaterThan(0);
      expect(check.available).toBe(false);
    }
  });
});

describe('BlobUrlRegistry', () => {
  function createRegistry() {
    const callbacks: Array<() => void> = [];
    const timers: TimerApi = {
      schedule(callback) {
        callbacks.push(callback);
        return () => {
          const index = callbacks.indexOf(callback);
          if (index >= 0) callbacks.splice(index, 1);
        };
      },
    };
    const revoked: string[] = [];
    let counter = 0;
    const registry = new BlobUrlRegistry({
      urlApi: {
        createObjectURL: () => `blob:fake-${(counter += 1)}`,
        revokeObjectURL: (url) => revoked.push(url),
      },
      timers,
      revokeDelayMs: 1_000,
    });
    return { registry, callbacks, revoked };
  }

  it('revokes lazily after the delay and cleans up timers', () => {
    const { registry, callbacks, revoked } = createRegistry();
    const url = registry.create(new Blob(['hello']));
    expect(registry.activeCount).toBe(1);

    registry.revoke(url);
    registry.revoke(url);
    expect(callbacks).toHaveLength(1);
    expect(revoked).toHaveLength(0);

    callbacks[0]?.();
    expect(revoked).toEqual([url]);
    expect(registry.activeCount).toBe(0);
  });

  it('supports immediate and bulk revocation', () => {
    const { registry, revoked } = createRegistry();
    const first = registry.create(new Blob(['a']));
    const second = registry.create(new Blob(['b']));
    registry.revokeImmediately(first);
    expect(revoked).toEqual([first]);
    registry.dispose();
    expect(revoked).toContain(second);
    expect(registry.activeCount).toBe(0);
    expect(() => registry.create(new Blob(['c']))).toThrow();
  });

  it('revokes immediately when the delay is zero', () => {
    const revoked: string[] = [];
    const registry = new BlobUrlRegistry({
      urlApi: { createObjectURL: () => 'blob:x', revokeObjectURL: (url) => revoked.push(url) },
      revokeDelayMs: 0,
    });
    const url = registry.create(new Blob(['a']));
    registry.revoke(url);
    expect(revoked).toEqual([url]);
  });

  it('ignores unknown URLs', () => {
    const { registry, revoked } = createRegistry();
    registry.revoke('blob:missing');
    expect(revoked).toHaveLength(0);
  });
});

describe('CancellationManager', () => {
  it('aborts once with a reason and stays idempotent', () => {
    const manager = new CancellationManager();
    expect(manager.cancelled).toBe(false);
    manager.cancel('stop');
    expect(manager.cancelled).toBe(true);
    expect(manager.signal.reason).toBeInstanceOf(DOMException);
    const reason = manager.signal.reason as DOMException;
    manager.cancel('again');
    expect(manager.signal.reason).toBe(reason);
  });
});
