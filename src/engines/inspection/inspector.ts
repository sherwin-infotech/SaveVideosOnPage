import {
  AppError,
  isAbortError,
  isAppError,
  isCancelled,
} from '@/shared/lib/errors';
import { anySignal, type Clock } from '@/shared/lib/async';
import {
  filenameFromUrl,
  parseContentDispositionFilename,
  sanitizeFileName,
} from '@/shared/lib/filename';
import {
  createHttpError,
  discardResponseBody,
  parseContentLength,
  parseContentRangeTotal,
} from '@/shared/lib/http';
import { detectMime, type MimeDetection } from './mime';
import { detectPlatform, unsupportedPlatformMessage } from './platform';
import { validateMediaUrl, validateRedirectedUrl, type UrlPolicyOptions } from './url-policy';
import { detectPlaybackSupport } from '../playback/playback-support';
import type { MediaInspection, MediaInspector, MediaInspectorOptions } from './types';

interface ResourceMetadata {
  readonly status: number;
  readonly finalUrl: string;
  readonly contentType: string | null;
  readonly contentLength: number | null;
  readonly contentDisposition: string | null;
  readonly acceptRangesHeader: boolean;
  readonly rangeSupport: 'supported' | 'unsupported' | 'unknown';
  readonly etag: string | null;
  readonly lastModified: string | null;
}

/**
 * Performs metadata inspection with HEAD, then a 1-byte ranged GET probe when
 * range support is not advertised or HEAD is rejected. The probe body is always
 * cancelled so inspection never downloads the media.
 */
export class HttpMediaInspector implements MediaInspector {
  private readonly fetchImpl: typeof fetch;
  private readonly policy: UrlPolicyOptions;
  private readonly timeoutMs: number;
  private readonly clock: Clock;
  private readonly canPlayType: (mimeType: string) => string;

  constructor(options: MediaInspectorOptions) {
    this.fetchImpl = (options.fetchImpl ?? fetch).bind(globalThis);
    this.policy = options.policy;
    this.timeoutMs = options.timeoutMs;
    this.clock = options.clock;
    this.canPlayType = options.canPlayType;
  }

  async inspect(rawUrl: string, options: { signal?: AbortSignal } = {}): Promise<MediaInspection> {
    const validation = validateMediaUrl(rawUrl, this.policy);
    if (!validation.ok) {
      throw new AppError('invalid-url', validation.issues.map((issue) => issue.message).join(' '), {
        hint: 'Check the address and use a public HTTPS link that points to a media file.',
      });
    }

    const requestedUrl = validation.url;
    const requestedPlatform = detectPlatform(requestedUrl);
    if (requestedPlatform.requiresExtraction) {
      throw new AppError('unsupported-source', unsupportedPlatformMessage(requestedPlatform), {
        hint: 'Use a direct media URL that you own or are permitted to access. SaveVideos does not bypass platform protections.',
      });
    }

    const policyWarnings = validation.warnings.map((warning) => warning.message);

    let metadata: ResourceMetadata;
    try {
      metadata = await this.readMetadata(requestedUrl, options.signal);
    } catch (error) {
      if (isCancelled(error)) throw error;
      if (
        isAppError(error) &&
        (error.code === 'cors-blocked' || error.code === 'network-error' || error.code === 'timeout')
      ) {
        return this.buildLimitedInspection(
          requestedUrl,
          requestedPlatform,
          policyWarnings,
          error,
        );
      }
      throw error;
    }

    const redirect = validateRedirectedUrl(requestedUrl, metadata.finalUrl, this.policy);
    if (!redirect.ok) {
      throw new AppError(
        'blocked-destination',
        `The source redirected to a destination that is not allowed: ${redirect.issues
          .map((issue) => issue.message)
          .join(' ')}`,
        { hint: 'SaveVideos refuses redirects to local, private or insecure destinations.' },
      );
    }

    const finalUrl = redirect.url;
    const finalPlatform = detectPlatform(finalUrl);
    const dispositionName = parseContentDispositionFilename(metadata.contentDisposition);
    const mime = detectMime({
      contentType: metadata.contentType,
      url: finalUrl.href,
      fileName: dispositionName,
    });
    const playback = detectPlaybackSupport(
      { kind: mime.kind, mimeType: mime.mimeType, playlistFormat: mime.playlistFormat },
      this.canPlayType,
    );
    const fileName = buildFileName({
      dispositionName,
      url: finalUrl.href,
      mime,
    });

    const warnings = [
      ...policyWarnings,
      ...redirect.warnings.map((warning) => warning.message),
      ...mime.warnings,
      ...describeConstraints(metadata, mime),
    ];

    return {
      requestedUrl: requestedUrl.href,
      finalUrl: finalUrl.href,
      host: finalUrl.host,
      platform: finalPlatform,
      mime,
      kind: mime.kind,
      playlistFormat: mime.playlistFormat,
      accessible: true,
      contentLength: metadata.contentLength,
      rangeSupport: metadata.rangeSupport,
      acceptRanges: metadata.rangeSupport === 'supported',
      fileName,
      contentDisposition: metadata.contentDisposition,
      etag: metadata.etag,
      lastModified: metadata.lastModified,
      playback,
      responseStatus: metadata.status,
      warnings: dedupe(warnings),
      inspectedAt: this.clock.now(),
    };
  }

  private async readMetadata(url: URL, externalSignal: AbortSignal | undefined): Promise<ResourceMetadata> {
    const headResponse = await this.request(url, {
      method: 'HEAD',
      signal: externalSignal,
    });
    const head = headResponse.ok ? extractMetadata(headResponse, 'head', url) : null;
    await discardResponseBody(headResponse);

    if (head && head.acceptRangesHeader) {
      return head;
    }

    // HEAD may be unsupported, or may not advertise range support. A one-byte
    // ranged GET tells us the truth (and provides metadata when HEAD failed).
    let probeResponse: Response;
    try {
      probeResponse = await this.request(url, {
        method: 'GET',
        headers: { Range: 'bytes=0-0' },
        signal: externalSignal,
      });
    } catch (error) {
      if (head) return head;
      throw error;
    }

    if (!probeResponse.ok && probeResponse.status !== 416) {
      await discardResponseBody(probeResponse);
      if (head) return head;
      throw createHttpError(probeResponse.status, probeResponse.statusText);
    }

    const probe = extractMetadata(probeResponse, 'probe', url);
    await discardResponseBody(probeResponse);

    if (!head) return probe;

    return {
      ...head,
      finalUrl: head.finalUrl,
      contentType: head.contentType ?? probe.contentType,
      contentLength: head.contentLength ?? probe.contentLength,
      contentDisposition: head.contentDisposition ?? probe.contentDisposition,
      acceptRangesHeader: head.acceptRangesHeader || probe.acceptRangesHeader,
      rangeSupport:
        probe.rangeSupport === 'supported' ? 'supported' : probe.rangeSupport,
      etag: head.etag ?? probe.etag,
      lastModified: head.lastModified ?? probe.lastModified,
    };
  }

  private async request(url: URL, init: RequestInit & { signal?: AbortSignal }): Promise<Response> {
    const timeoutController = new AbortController();
    const timer = setTimeout(() => {
      timeoutController.abort(new DOMException('Inspection timed out', 'TimeoutError'));
    }, this.timeoutMs);

    const signal = anySignal([init.signal, timeoutController.signal]);
    try {
      const response = await this.fetchImpl(url, {
        method: init.method,
        headers: init.headers,
        mode: 'cors',
        credentials: 'omit',
        redirect: 'follow',
        cache: 'no-store',
        signal,
      });
      if (response.type === 'opaque') {
        throw new AppError(
          'cors-blocked',
          'The browser returned an opaque response, so its metadata cannot be read.',
        );
      }
      return response;
    } catch (error) {
      if (isAppError(error)) throw error;
      if (init.signal?.aborted) {
        throw new AppError('cancelled', 'Inspection was cancelled.', { cause: error });
      }
      if (timeoutController.signal.aborted || isAbortError(error)) {
        throw new AppError(
          'timeout',
          `The source did not respond within ${Math.round(this.timeoutMs / 1000)} seconds.`,
          { retryable: true, cause: error },
        );
      }
      throw new AppError(
        'cors-blocked',
        'The browser could not read this source. The server may not allow cross-origin reads (CORS), or the network request failed.',
        {
          hint: 'SaveVideos will not proxy around CORS. You can still try the preview, but a downloadable file cannot be prepared from a blocked response.',
          retryable: false,
          cause: error,
        },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private buildLimitedInspection(
    requestedUrl: URL,
    platform: ReturnType<typeof detectPlatform>,
    policyWarnings: readonly string[],
    accessError: AppError,
  ): MediaInspection {
    const mime = detectMime({ contentType: null, url: requestedUrl.href, fileName: null });
    const playback = detectPlaybackSupport(
      { kind: mime.kind, mimeType: mime.mimeType, playlistFormat: mime.playlistFormat },
      this.canPlayType,
    );

    if (!playback.supported || mime.kind === 'unknown' || mime.kind === 'page') {
      throw accessError;
    }

    const fileName = buildFileName({ dispositionName: null, url: requestedUrl.href, mime });
    return {
      requestedUrl: requestedUrl.href,
      finalUrl: requestedUrl.href,
      host: requestedUrl.host,
      platform,
      mime,
      kind: mime.kind,
      playlistFormat: mime.playlistFormat,
      accessible: false,
      contentLength: null,
      rangeSupport: 'unknown',
      acceptRanges: false,
      fileName,
      contentDisposition: null,
      etag: null,
      lastModified: null,
      playback,
      responseStatus: null,
      warnings: dedupe([
        ...policyWarnings,
        ...mime.warnings,
        `${accessError.message} Preview is provided directly by the browser; buffering is unavailable.`,
      ]),
      inspectedAt: this.clock.now(),
    };
  }
}

function extractMetadata(
  response: Response,
  mode: 'head' | 'probe',
  requestedUrl: URL,
): ResourceMetadata {
  const acceptRangesHeader =
    (response.headers.get('accept-ranges') ?? '').trim().toLowerCase() === 'bytes';
  const contentRange = response.headers.get('content-range');
  const contentRangeTotal = parseContentRangeTotal(contentRange);
  const isPartial = response.status === 206;
  const isFullProbe = mode === 'probe' && response.status === 200;

  let contentLength: number | null = null;
  if (mode === 'head' || isFullProbe) {
    contentLength = parseContentLength(response.headers.get('content-length'));
  }
  if (contentLength === null && contentRangeTotal !== null) {
    contentLength = contentRangeTotal;
  }

  return {
    status: response.status,
    finalUrl: response.url || requestedUrl.href,
    contentType: response.headers.get('content-type'),
    contentLength,
    contentDisposition: response.headers.get('content-disposition'),
    acceptRangesHeader,
    rangeSupport:
      mode === 'head'
        ? acceptRangesHeader
          ? 'supported'
          : 'unknown'
        : isPartial
          ? 'supported'
          : 'unsupported',
    etag: response.headers.get('etag'),
    lastModified: response.headers.get('last-modified'),
  };
}

function buildFileName(input: {
  dispositionName: string | null;
  url: string;
  mime: MimeDetection;
}): string {
  const extension = input.mime.extension;
  const disposition = input.dispositionName
    ? sanitizeFileName(input.dispositionName, '')
    : '';

  if (disposition) {
    return hasExtension(disposition) ? disposition : appendExtension(disposition, extension);
  }

  const fallbackBase = `savevideos-${new URL(input.url).hostname.replace(/[^a-z0-9.-]/gi, '-')}`;
  const fromUrl = filenameFromUrl(input.url, fallbackBase);
  if (fromUrl !== fallbackBase && hasExtension(fromUrl)) {
    return sanitizeFileName(fromUrl, appendExtension(fallbackBase, extension));
  }
  return appendExtension(sanitizeFileName(fromUrl, fallbackBase), extension);
}

function hasExtension(name: string): boolean {
  return /\.[a-z0-9]{1,8}$/i.test(name);
}

function appendExtension(base: string, extension: string | null): string {
  if (!extension) return base;
  const suffix = `.${extension}`;
  return base.toLowerCase().endsWith(suffix) ? base : `${base}${suffix}`;
}

function describeConstraints(
  metadata: ResourceMetadata,
  mime: MimeDetection,
): string[] {
  const warnings: string[] = [];
  if (metadata.contentLength === null) {
    warnings.push(
      'The server did not report a file size. Progress will show received bytes without inventing a percentage.',
    );
  }
  if (metadata.rangeSupport === 'unsupported') {
    warnings.push(
      'The server does not support range requests. An interrupted download must restart from the beginning.',
    );
  }
  if (metadata.rangeSupport === 'unknown') {
    warnings.push('Range request support could not be determined; resume may not be available.');
  }
  if (mime.kind === 'page') {
    warnings.push(
      'This URL returns an HTML page rather than a media file. SaveVideos does not extract media from pages.',
    );
  }
  if (mime.kind === 'unknown') {
    warnings.push(
      'The media type could not be identified from the response. SaveVideos will not claim it is playable or downloadable.',
    );
  }
  if (mime.kind === 'playlist') {
    warnings.push(
      `This is a ${mime.playlistFormat === 'dash' ? 'DASH' : 'HLS'} playlist. M0 does not assemble playlist segments into a file.`,
    );
  }
  if (metadata.contentLength === 0) {
    warnings.push('The source reports an empty file.');
  }
  return warnings;
}

function dedupe(values: readonly string[]): string[] {
  return [...new Set(values)];
}

