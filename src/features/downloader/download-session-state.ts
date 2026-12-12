import type { AppErrorInfo } from '@/shared/lib/errors';
import type { MediaInspection } from '@/engines/inspection/types';
import type { InstagramInspection } from '@/engines/instagram/types';
import type { ProcessingDecision } from '@/engines/processing/types';
import type { StorageKind } from '@/engines/storage/types';
import type { DeliveryMethod } from '@/engines/download/delivery';

export type DownloaderPhase =
  | 'idle'
  | 'inspecting'
  | 'unsupported'
  | 'preview-ready'
  | 'buffering'
  | 'preparing'
  | 'ready'
  | 'downloading'
  | 'completed'
  | 'cancelled'
  | 'failed';

export interface ProgressState {
  readonly receivedBytes: number;
  readonly totalBytes: number | null;
  readonly percent: number | null;
  readonly rateBytesPerSecond: number | null;
  readonly resumedFromBytes: number;
}

export interface PreparedDescriptor {
  readonly assetId: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly size: number;
  readonly storageKind: StorageKind;
}

export interface StorageSelectionState {
  readonly kind: StorageKind;
  readonly fellBack: boolean;
  readonly notices: readonly string[];
}

export interface DeliveryProgress {
  readonly savedBytes: number;
  readonly totalBytes: number;
}

export interface DownloaderState {
  readonly phase: DownloaderPhase;
  /** Held in memory only; never persisted. */
  readonly url: string | null;
  readonly inspection: MediaInspection | null;
  readonly decision: ProcessingDecision | null;
  readonly progress: ProgressState;
  readonly prepared: PreparedDescriptor | null;
  readonly storage: StorageSelectionState | null;
  readonly delivery: DeliveryProgress | null;
  readonly deliveryMethod: DeliveryMethod | null;
  readonly error: AppErrorInfo | null;
  readonly notices: readonly string[];
  /** Present when the current URL is an Instagram post, even if extraction was blocked. */
  readonly instagram: InstagramInspection | null;
  /** Asset currently selected for preparation/delivery inside an Instagram post. */
  readonly instagramAssetId: string | null;
}

export const INITIAL_PROGRESS: ProgressState = {
  receivedBytes: 0,
  totalBytes: null,
  percent: null,
  rateBytesPerSecond: null,
  resumedFromBytes: 0,
};

export const INITIAL_DOWNLOADER_STATE: DownloaderState = {
  phase: 'idle',
  url: null,
  inspection: null,
  decision: null,
  progress: INITIAL_PROGRESS,
  prepared: null,
  storage: null,
  delivery: null,
  deliveryMethod: null,
  error: null,
  notices: [],
  instagram: null,
  instagramAssetId: null,
};

export type DownloaderAction =
  | { readonly type: 'inspect/start'; readonly url: string }
  | {
      readonly type: 'inspect/success';
      readonly inspection: MediaInspection;
      readonly decision: ProcessingDecision;
      readonly autoPrepare: boolean;
    }
  | { readonly type: 'inspect/instagram'; readonly instagram: InstagramInspection }
  | { readonly type: 'instagram/select'; readonly assetId: string }
  | { readonly type: 'inspect/failure'; readonly error: AppErrorInfo }
  | { readonly type: 'prepare/start' }
  | { readonly type: 'prepare/storage'; readonly storage: StorageSelectionState }
  | {
      readonly type: 'prepare/progress';
      readonly receivedBytes: number;
      readonly totalBytes: number | null;
      readonly percent: number | null;
      readonly rateBytesPerSecond: number | null;
      readonly resumedFromBytes: number;
    }
  | { readonly type: 'prepare/finalizing' }
  | {
      readonly type: 'prepare/ready';
      readonly prepared: PreparedDescriptor;
      readonly totalBytes: number | null;
    }
  | { readonly type: 'prepare/failure'; readonly error: AppErrorInfo }
  | { readonly type: 'download/start' }
  | {
      readonly type: 'download/progress';
      readonly savedBytes: number;
      readonly totalBytes: number;
    }
  | { readonly type: 'download/success'; readonly method: DeliveryMethod }
  | { readonly type: 'download/failure'; readonly error: AppErrorInfo }
  | { readonly type: 'cancel' }
  | { readonly type: 'reset' }
  | { readonly type: 'notice'; readonly message: string }
  | { readonly type: 'error/clear' };

const MAX_NOTICES = 6;

export function downloaderReducer(
  state: DownloaderState,
  action: DownloaderAction,
): DownloaderState {
  switch (action.type) {
    case 'inspect/start':
      return {
        ...INITIAL_DOWNLOADER_STATE,
        phase: 'inspecting',
        url: action.url,
      };

    case 'inspect/success': {
      const phase: DownloaderPhase =
        action.decision.mode === 'unsupported'
          ? 'unsupported'
          : action.decision.mode === 'preview-only'
            ? 'preview-ready'
            : action.autoPrepare
              ? 'buffering'
              : 'preview-ready';
      const total = action.inspection.contentLength;
      return {
        ...INITIAL_DOWNLOADER_STATE,
        phase,
        url: action.inspection.requestedUrl,
        inspection: action.inspection,
        decision: action.decision,
        progress: {
          ...INITIAL_PROGRESS,
          totalBytes: total,
          percent: total !== null && total > 0 ? 0 : null,
        },
        notices: mergedNotices([], action.decision.notices),
      };
    }

    case 'inspect/failure':
      return {
        ...state,
        phase: action.error.code === 'unsupported-source' ? 'unsupported' : 'failed',
        error: action.error,
        inspection: null,
        decision: null,
        prepared: null,
        storage: null,
        delivery: null,
        instagram: null,
        instagramAssetId: null,
      };

    case 'inspect/instagram': {
      const instagram = action.instagram;
      const accessible = instagram.items.filter(
        (item) =>
          item.inspection !== null && item.inspection.accessible && isMediaKind(item.inspection.kind),
      );
      const first = accessible[0] ?? null;
      const primary = first?.inspection ?? instagram.items[0]?.inspection ?? null;
      const decision: ProcessingDecision = first
        ? {
            mode: 'direct',
            capabilityId: 'native-stream',
            label: 'Instagram media (browser stream)',
            canPrepare: true,
            reason: null,
            notices: [],
          }
        : {
            mode: 'unsupported',
            capabilityId: null,
            label: 'Instagram page',
            canPrepare: false,
            reason:
              instagram.reason ??
              'No readable Instagram media was found. SaveVideos will not guess private endpoints or bypass access controls.',
            notices: [],
          };
      const total = primary?.contentLength ?? null;
      return {
        ...INITIAL_DOWNLOADER_STATE,
        phase: first ? 'preview-ready' : 'unsupported',
        url: instagram.target.pageUrl,
        inspection: primary,
        decision,
        instagram,
        progress: {
          ...INITIAL_PROGRESS,
          totalBytes: total,
          percent: total !== null && total > 0 ? 0 : null,
        },
        notices: mergedNotices([], [
          ...instagram.warnings,
          ...(instagram.reason ? [instagram.reason] : []),
        ]),
      };
    }

    case 'instagram/select': {
      const item = state.instagram?.items.find((entry) => entry.asset.id === action.assetId);
      if (!item?.inspection || !item.inspection.accessible) return state;
      const total = item.inspection.contentLength;
      return {
        ...state,
        phase: 'preview-ready',
        instagramAssetId: action.assetId,
        inspection: item.inspection,
        decision: {
          mode: 'direct',
          capabilityId: 'native-stream',
          label: 'Instagram media (browser stream)',
          canPrepare: true,
          reason: null,
          notices: [],
        },
        prepared: null,
        storage: null,
        delivery: null,
        deliveryMethod: null,
        error: null,
        progress: {
          ...INITIAL_PROGRESS,
          totalBytes: total,
          percent: total !== null && total > 0 ? 0 : null,
        },
      };
    }

    case 'prepare/start':
      if (state.phase !== 'preview-ready' && state.phase !== 'failed') return state;
      if (!state.inspection || state.decision?.mode !== 'direct') return state;
      return {
        ...state,
        phase: 'buffering',
        error: null,
        progress: {
          ...INITIAL_PROGRESS,
          totalBytes: state.inspection.contentLength,
          percent:
            state.inspection.contentLength !== null && state.inspection.contentLength > 0
              ? 0
              : null,
        },
      };

    case 'prepare/storage':
      return { ...state, storage: action.storage };

    case 'prepare/progress':
      if (state.phase !== 'buffering' && state.phase !== 'preparing') return state;
      return {
        ...state,
        progress: {
          receivedBytes: action.receivedBytes,
          totalBytes: action.totalBytes,
          percent: action.percent,
          rateBytesPerSecond: action.rateBytesPerSecond,
          resumedFromBytes: action.resumedFromBytes,
        },
      };

    case 'prepare/finalizing':
      if (state.phase !== 'buffering') return state;
      return { ...state, phase: 'preparing' };

    case 'prepare/ready': {
      if (state.phase !== 'buffering' && state.phase !== 'preparing') return state;
      const total = action.totalBytes;
      return {
        ...state,
        phase: 'ready',
        prepared: action.prepared,
        error: null,
        progress: {
          ...state.progress,
          receivedBytes: action.prepared.size,
          totalBytes: total,
          percent: total !== null && total > 0 ? 100 : state.progress.percent,
          rateBytesPerSecond: null,
        },
      };
    }

    case 'prepare/failure':
      return {
        ...state,
        phase: 'failed',
        prepared: null,
        storage: null,
        error: action.error,
        progress: { ...state.progress, rateBytesPerSecond: null },
      };

    case 'download/start':
      if (!state.prepared) return state;
      if (state.phase !== 'ready' && state.phase !== 'failed') return state;
      return {
        ...state,
        phase: 'downloading',
        deliveryMethod: null,
        delivery: { savedBytes: 0, totalBytes: state.prepared.size },
        error: null,
      };

    case 'download/progress':
      if (state.phase !== 'downloading') return state;
      return {
        ...state,
        delivery: {
          savedBytes: action.savedBytes,
          totalBytes: action.totalBytes,
        },
      };

    case 'download/success':
      return {
        ...state,
        phase: 'completed',
        deliveryMethod: action.method,
        delivery: state.prepared
          ? {
              savedBytes: state.prepared.size,
              totalBytes: state.prepared.size,
            }
          : state.delivery,
        error: null,
      };

    case 'download/failure':
      return {
        ...state,
        phase: 'failed',
        error: action.error,
      };

    case 'cancel':
      if (!isBusyPhase(state.phase)) return state;
      return {
        ...state,
        phase: 'cancelled',
        prepared: null,
        storage: null,
        delivery: null,
        deliveryMethod: null,
        error: null,
        progress: { ...state.progress, rateBytesPerSecond: null },
      };

    case 'reset':
      return INITIAL_DOWNLOADER_STATE;

    case 'notice':
      return {
        ...state,
        notices: mergedNotices(state.notices, [action.message]),
      };

    case 'error/clear':
      return { ...state, error: null };
  }
}

export function isBusyPhase(phase: DownloaderPhase): boolean {
  return (
    phase === 'inspecting' ||
    phase === 'buffering' ||
    phase === 'preparing' ||
    phase === 'downloading'
  );
}

export function canPrepare(state: DownloaderState): boolean {
  return (
    state.decision?.mode === 'direct' &&
    (state.phase === 'preview-ready' || state.phase === 'failed') &&
    state.inspection !== null
  );
}

export function canDownload(state: DownloaderState): boolean {
  return (
    state.prepared !== null &&
    (state.phase === 'ready' || state.phase === 'failed')
  );
}

export function canCancel(state: DownloaderState): boolean {
  return isBusyPhase(state.phase);
}

export function isInstagramAssetPrepared(
  state: DownloaderState,
  assetId: string,
): boolean {
  return (
    state.instagramAssetId === assetId &&
    state.prepared !== null &&
    (state.phase === 'ready' || state.phase === 'failed')
  );
}

function isMediaKind(kind: MediaInspection['kind']): boolean {
  return kind === 'video' || kind === 'audio' || kind === 'image';
}

function mergedNotices(
  existing: readonly string[],
  additions: readonly string[],
): readonly string[] {
  const next = [...existing];
  for (const message of additions) {
    if (!next.includes(message)) next.push(message);
  }
  return next.slice(-MAX_NOTICES);
}
