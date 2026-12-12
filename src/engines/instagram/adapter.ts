import { toAppError, isCancelled } from '@/shared/lib/errors';
import { anySignal, type Clock } from '@/shared/lib/async';
import { validateMediaUrl, type UrlPolicyOptions } from '../inspection/url-policy';
import type { MediaInspector } from '../inspection/types';
import { extractInstagramMetadata, type InstagramCandidate } from './extract';
import type { InstagramTarget } from './url';
import type {
  InstagramAsset,
  InstagramAssetInspection,
  InstagramInspection,
  InstagramSource,
  InstagramStatus,
} from './types';

export interface InstagramAdapterOptions {
  readonly inspector: MediaInspector;
  readonly policy: UrlPolicyOptions;
  readonly timeoutMs: number;
  readonly clock: Clock;
  readonly fetchImpl?: typeof fetch;
}

export interface InstagramInspectOptions {
  readonly signal?: AbortSignal;
}

export interface InstagramAdapter {
  inspect(
    target: InstagramTarget,
    options?: InstagramInspectOptions,
  ): Promise<InstagramInspection>;
}

interface DocumentResult {
  readonly ok: boolean;
  readonly html: string | null;
  readonly source: InstagramSource;
  readonly status: InstagramStatus;
  readonly reason: string;
}

const MAX_CANDIDATES = 12;
const MAX_HTML_BYTES = 8 * 1024 * 1024;

/**
 * Browser-only Instagram adapter.
 *
 * It attempts the public post page first and the official embed page second,
 * both with `credentials: 'omit'`. Instagram normally omits
 * `Access-Control-Allow-Origin` on these documents, so the browser cannot read
 * them; that outcome is reported as `cors-blocked` rather than guessed around.
 */
export class HttpInstagramAdapter implements InstagramAdapter {
  private readonly inspector: MediaInspector;
  private readonly policy: UrlPolicyOptions;
  private readonly timeoutMs: number;
  private readonly clock: Clock;
  private readonly fetchImpl: typeof fetch;

  constructor(options: InstagramAdapterOptions) {
    this.inspector = options.inspector;
    this.policy = options.policy;
    this.timeoutMs = options.timeoutMs;
    this.clock = options.clock;
    this.fetchImpl = (options.fetchImpl ?? fetch).bind(globalThis);
  }

  async inspect(
    target: InstagramTarget,
    options: InstagramInspectOptions = {},
  ): Promise<InstagramInspection> {
    const document = await this.fetchDocument(target, options.signal);
    if (!document.ok || !document.html) {
      return this.blockedResult(target, document.status, document.reason, document.source);
    }

    const metadata = extractInstagramMetadata(document.html);
    if (metadata.candidates.length === 0) {
      const login = looksLikeLoginWall(document.html);
      return this.blockedResult(
        target,
        login ? 'login-required' : 'invalid-response',
        login
          ? 'Instagram returned a sign-in or consent page instead of the post. SaveVideos does not sign in, reuse cookies or bypass a login wall.'
          : 'The page was readable, but it did not expose a recognizable video, image or carousel. Instagram may have changed its markup, or the post may have been removed.',
        document.source,
      );
    }

    const { items, warnings } = await this.inspectCandidates(
      metadata.candidates,
      options.signal,
    );
    const accessible = items.filter(
      (item) =>
        item.inspection?.accessible === true &&
        (item.inspection.kind === 'video' ||
          item.inspection.kind === 'image' ||
          item.inspection.kind === 'audio'),
    );
    const status: InstagramStatus =
      accessible.length === 0
        ? 'blocked-assets'
        : accessible.length === items.length
          ? 'ok'
          : 'partial';

    const mediaWarnings = [
      ...warnings,
      'Instagram media URLs are signed and can expire. If a save fails, re-inspect the post to obtain fresh links.',
    ];

    return {
      target,
      contentType: target.contentType,
      status,
      source: document.source,
      title: metadata.title,
      caption: metadata.caption,
      thumbnailUrl: metadata.thumbnailUrl,
      items,
      reason: statusReason(status, items.length, accessible.length),
      warnings: mediaWarnings,
      inspectedAt: this.clock.now(),
    };
  }

  private async fetchDocument(
    target: InstagramTarget,
    signal: AbortSignal | undefined,
  ): Promise<DocumentResult> {
    const attempts: ReadonlyArray<{ source: Exclude<InstagramSource, null>; url: string }> = [
      { source: 'page', url: target.pageUrl },
      { source: 'embed', url: target.embedUrl },
    ];

    let lastFailure: DocumentResult | null = null;
    for (const attempt of attempts) {
      try {
        const response = await this.request(attempt.url, signal);
        if (response.type === 'opaque') {
          lastFailure = {
            ok: false,
            html: null,
            source: attempt.source,
            status: 'cors-blocked',
            reason:
              'The browser received an opaque response, so the post HTML cannot be read. SaveVideos will not proxy around CORS.',
          };
          continue;
        }

        if (!response.ok) {
          const terminal = terminalStatus(response.status);
          if (terminal) {
            return {
              ok: false,
              html: null,
              source: attempt.source,
              status: terminal.status,
              reason: terminal.reason,
            };
          }
          lastFailure = {
            ok: false,
            html: null,
            source: attempt.source,
            status: response.status >= 500 ? 'network-error' : 'invalid-response',
            reason: `Instagram responded with HTTP ${response.status}. No media metadata was returned.`,
          };
          continue;
        }

        const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
        if (contentType && !contentType.includes('html')) {
          lastFailure = {
            ok: false,
            html: null,
            source: attempt.source,
            status: 'invalid-response',
            reason: `Instagram returned ${contentType} instead of the post HTML.`,
          };
          continue;
        }

        const declaredLength = Number(response.headers.get('content-length') ?? '0');
        if (Number.isFinite(declaredLength) && declaredLength > MAX_HTML_BYTES) {
          lastFailure = {
            ok: false,
            html: null,
            source: attempt.source,
            status: 'invalid-response',
            reason: 'The post HTML exceeded the metadata size limit.',
          };
          continue;
        }

        const html = await response.text();
        if (html.length === 0) {
          lastFailure = {
            ok: false,
            html: null,
            source: attempt.source,
            status: 'invalid-response',
            reason: 'Instagram returned an empty document.',
          };
          continue;
        }

        return { ok: true, html, source: attempt.source, status: 'ok', reason: '' };
      } catch (error) {
        if (isCancelled(error)) throw error;
        if (signal?.aborted) throw error;
        lastFailure = {
          ok: false,
          html: null,
          source: attempt.source,
          status: 'cors-blocked',
          reason: corsReason(attempt.source),
        };
      }
    }

    return (
      lastFailure ?? {
        ok: false,
        html: null,
        source: null,
        status: 'network-error',
        reason: 'No Instagram document could be requested from this browser.',
      }
    );
  }

  private async request(url: string, signal: AbortSignal | undefined): Promise<Response> {
    const timeoutController = new AbortController();
    const timer = setTimeout(() => {
      timeoutController.abort(new DOMException('Instagram request timed out', 'TimeoutError'));
    }, this.timeoutMs);
    try {
      return await this.fetchImpl(url, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        redirect: 'follow',
        cache: 'no-store',
        signal: anySignal([signal, timeoutController.signal]),
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private async inspectCandidates(
    candidates: readonly InstagramCandidate[],
    signal: AbortSignal | undefined,
  ): Promise<{ items: InstagramAssetInspection[]; warnings: string[] }> {
    const warnings: string[] = [];
    const items: InstagramAssetInspection[] = [];
    const selected = candidates.slice(0, MAX_CANDIDATES);
    if (candidates.length > selected.length) {
      warnings.push(
        `Only the first ${MAX_CANDIDATES} media items were inspected. The post contains more items than this build lists at once.`,
      );
    }

    for (const [index, candidate] of selected.entries()) {
      const validation = validateMediaUrl(candidate.url, this.policy);
      if (!validation.ok) {
        warnings.push(
          'One discovered media URL was skipped because it did not pass the browser safety policy.',
        );
        continue;
      }

      const asset: InstagramAsset = {
        id: `${candidate.role}-${index + 1}`,
        role: candidate.role,
        url: candidate.url,
        thumbnailUrl: candidate.thumbnailUrl,
        width: candidate.width,
        height: candidate.height,
        title: null,
        isPoster: candidate.isPoster === true,
      };

      try {
        const inspection = await this.inspector.inspect(validation.url.href, { signal });
        items.push({ asset, inspection, error: null });
      } catch (error) {
        if (isCancelled(error)) throw error;
        if (signal?.aborted) throw error;
        const info = toAppError(error).toInfo();
        items.push({ asset, inspection: null, error: info });
      }
    }

    return { items, warnings };
  }

  private blockedResult(
    target: InstagramTarget,
    status: InstagramStatus,
    reason: string,
    source: InstagramSource,
  ): InstagramInspection {
    return {
      target,
      contentType: target.contentType,
      status,
      source,
      title: null,
      caption: null,
      thumbnailUrl: null,
      items: [],
      reason,
      warnings: [],
      inspectedAt: this.clock.now(),
    };
  }
}

function terminalStatus(status: number): { status: InstagramStatus; reason: string } | null {
  if (status === 404 || status === 410) {
    return {
      status: 'not-found',
      reason: 'Instagram reports that this post is unavailable, deleted or private.',
    };
  }
  if (status === 429) {
    return {
      status: 'rate-limited',
      reason:
        'Instagram rate-limited this browser. Wait a while and try again; SaveVideos will not rotate identities or proxy the request.',
    };
  }
  if (status === 401 || status === 403) {
    return {
      status: 'login-required',
      reason:
        'Instagram requires authentication for this post. SaveVideos does not sign in, reuse session cookies or bypass access controls.',
    };
  }
  return null;
}

function corsReason(source: Exclude<InstagramSource, null>): string {
  const document = source === 'embed' ? 'embed document' : 'post page';
  return `Instagram served the ${document} without Access-Control-Allow-Origin. The browser therefore cannot read the HTML that contains the video and thumbnail URLs. The request is blocked at the CORS boundary before any parsing happens. SaveVideos will not proxy around it; the official embed can still be displayed.`;
}

function looksLikeLoginWall(html: string): boolean {
  const markers = [
    '/accounts/login/',
    'loginForm',
    'Sign up for Instagram',
    'Log in to Instagram',
    'login_form',
  ];
  return markers.some((marker) => html.includes(marker));
}

function statusReason(
  status: InstagramStatus,
  total: number,
  accessible: number,
): string | null {
  if (status === 'ok') return null;
  if (status === 'partial') {
    return `${accessible} of ${total} discovered resources are readable in this browser. Only readable items show download controls.`;
  }
  if (status === 'blocked-assets') {
    return 'Instagram exposed media URLs in the post HTML, but the media CDN refused cross-origin reads in this browser. The resources can be listed, but their bytes cannot be buffered or saved.';
  }
  return null;
}
