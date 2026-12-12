import type { AppErrorInfo } from '@/shared/lib/errors';
import type { MediaInspection } from '../inspection/types';
import type { InstagramContentType, InstagramTarget } from './url';

export type InstagramStatus =
  | 'ok'
  | 'partial'
  | 'blocked-assets'
  | 'cors-blocked'
  | 'login-required'
  | 'not-found'
  | 'rate-limited'
  | 'invalid-response'
  | 'network-error';

export type InstagramSource = 'page' | 'embed' | null;

export type InstagramAssetRole = 'video' | 'image';

export interface InstagramAsset {
  readonly id: string;
  readonly role: InstagramAssetRole;
  readonly url: string;
  readonly thumbnailUrl: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly title: string | null;
  /** Poster image of a video post, not an additional carousel slide. */
  readonly isPoster?: boolean;
}

export interface InstagramAssetInspection {
  readonly asset: InstagramAsset;
  /** Present when the browser could inspect the resource (even if not readable). */
  readonly inspection: MediaInspection | null;
  /** Human-readable reason when this individual resource could not be inspected. */
  readonly error: AppErrorInfo | null;
}

export interface InstagramInspection {
  readonly target: InstagramTarget;
  readonly contentType: InstagramContentType;
  readonly status: InstagramStatus;
  readonly source: InstagramSource;
  readonly title: string | null;
  readonly caption: string | null;
  readonly thumbnailUrl: string | null;
  readonly items: readonly InstagramAssetInspection[];
  readonly reason: string | null;
  readonly warnings: readonly string[];
  readonly inspectedAt: number;
}

export function instagramStatusLabel(status: InstagramStatus): string {
  switch (status) {
    case 'ok':
      return 'Media readable';
    case 'partial':
      return 'Partially readable';
    case 'blocked-assets':
      return 'Media blocked (CORS)';
    case 'cors-blocked':
      return 'Page blocked (CORS)';
    case 'login-required':
      return 'Login required';
    case 'not-found':
      return 'Post not found';
    case 'rate-limited':
      return 'Rate limited';
    case 'invalid-response':
      return 'No media found';
    default:
      return 'Network failure';
  }
}
