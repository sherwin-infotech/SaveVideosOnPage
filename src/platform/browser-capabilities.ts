/**
 * Feature detection for the browser runtime.
 *
 * Detection is defensive: every probe is guarded so the app can render a
 * truthful capability report even in private windows, older browsers and tests.
 */

export interface BrowserCapabilities {
  readonly secureContext: boolean;
  readonly responseStreaming: boolean;
  readonly opfs: boolean;
  readonly indexedDb: boolean;
  readonly storageEstimate: boolean;
  readonly persistentStorage: boolean;
  readonly fileSystemAccess: boolean;
  readonly saveFilePicker: boolean;
  readonly clipboardRead: boolean;
  readonly webAssembly: boolean;
  readonly sharedArrayBuffer: boolean;
  readonly crossOriginIsolated: boolean;
  readonly canPlayType: (mimeType: string) => string;
}

interface ScopeLike {
  readonly navigator?: {
    readonly storage?: {
      readonly estimate?: unknown;
      readonly persist?: unknown;
      readonly persisted?: unknown;
      readonly getDirectory?: unknown;
    };
    readonly clipboard?: { readonly readText?: unknown };
    readonly mediaCapabilities?: unknown;
  };
  readonly indexedDB?: unknown;
  readonly isSecureContext?: boolean;
  readonly crossOriginIsolated?: boolean;
  readonly WebAssembly?: unknown;
  readonly SharedArrayBuffer?: unknown;
  readonly ReadableStream?: unknown;
  readonly Response?: { readonly prototype?: object };
  readonly document?: {
    createElement(tagName: string): { canPlayType?: (type: string) => string };
  };
  readonly showSaveFilePicker?: unknown;
}

export function detectBrowserCapabilities(
  scope: ScopeLike = globalThis as unknown as ScopeLike,
): BrowserCapabilities {
  const navigatorRef = scope.navigator;
  const storage = navigatorRef?.storage;

  const responseStreaming = probe(() => {
    return (
      typeof scope.ReadableStream !== 'undefined' &&
      typeof scope.Response !== 'undefined' &&
      'body' in (scope.Response?.prototype ?? {})
    );
  }, typeof scope.ReadableStream !== 'undefined');

  const canPlayType = (mimeType: string): string => {
    if (!scope.document) return '';
    try {
      const video = scope.document.createElement('video');
      if (typeof video.canPlayType !== 'function') return '';
      return video.canPlayType(mimeType);
    } catch {
      return '';
    }
  };

  return {
    secureContext: scope.isSecureContext === true,
    responseStreaming,
    opfs: Boolean(storage && typeof storage.getDirectory === 'function'),
    indexedDb: typeof scope.indexedDB !== 'undefined',
    storageEstimate: Boolean(storage && typeof storage.estimate === 'function'),
    persistentStorage: Boolean(storage && typeof storage.persist === 'function'),
    fileSystemAccess: typeof scope.showSaveFilePicker === 'function',
    saveFilePicker: typeof scope.showSaveFilePicker === 'function',
    clipboardRead: Boolean(navigatorRef?.clipboard && typeof navigatorRef.clipboard.readText === 'function'),
    webAssembly: typeof scope.WebAssembly !== 'undefined',
    sharedArrayBuffer: typeof scope.SharedArrayBuffer !== 'undefined',
    crossOriginIsolated: scope.crossOriginIsolated === true,
    canPlayType,
  };
}

export interface CapabilityCheck {
  readonly id: string;
  readonly label: string;
  readonly available: boolean;
  readonly detail: string;
}

/** Capability cards rendered in Settings and the technical details panel. */
export function describeCapabilities(
  capabilities: BrowserCapabilities,
): readonly CapabilityCheck[] {
  return [
    {
      id: 'streams',
      label: 'Streaming responses',
      available: capabilities.responseStreaming,
      detail: capabilities.responseStreaming
        ? 'Responses are read incrementally, never as one in-memory buffer.'
        : 'This browser cannot stream responses; downloads are unavailable.',
    },
    {
      id: 'opfs',
      label: 'Origin Private File System',
      available: capabilities.opfs,
      detail: capabilities.opfs
        ? 'Preferred storage: files are streamed to disk-backed private storage.'
        : 'Not available. SaveVideos falls back to IndexedDB or memory.',
    },
    {
      id: 'idb',
      label: 'IndexedDB',
      available: capabilities.indexedDb,
      detail: capabilities.indexedDb
        ? 'Used as a chunked fallback when OPFS is unavailable.'
        : 'Unavailable. Only the limited memory fallback remains.',
    },
    {
      id: 'fsa',
      label: 'File System Access',
      available: capabilities.fileSystemAccess,
      detail: capabilities.fileSystemAccess
        ? 'You can save large files straight to a location you choose.'
        : 'SaveVideos will use the browser download manager instead.',
    },
    {
      id: 'quota',
      label: 'Storage quota reporting',
      available: capabilities.storageEstimate,
      detail: capabilities.storageEstimate
        ? 'Free space is checked before a download starts.'
        : 'The browser does not report quota; storage errors are handled as they occur.',
    },
    {
      id: 'clipboard',
      label: 'Clipboard paste',
      available: capabilities.clipboardRead,
      detail: capabilities.clipboardRead
        ? 'The Paste button can read a URL after your permission.'
        : 'Use your keyboard to paste into the URL field.',
    },
  ];
}

function probe(check: () => boolean, fallback: boolean): boolean {
  try {
    return check() && fallback;
  } catch {
    return false;
  }
}
