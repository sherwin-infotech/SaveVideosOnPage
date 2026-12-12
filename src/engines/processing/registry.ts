import type { MediaInspection } from '../inspection/types';
import type { ProcessingCapability, ProcessingDecision } from './types';

export type { ProcessingCapability, ProcessingDecision } from './types';

export interface ProcessingRuntime {
  readonly webAssembly: boolean;
  readonly sharedArrayBuffer: boolean;
  readonly crossOriginIsolated: boolean;
}

/**
 * Capability registry.
 *
 * Availability is explicit and truthful: planned adapters report why they
 * cannot run instead of silently pretending to process media. The M0 direct
 * stream adapter is the only executable path.
 */
export class ProcessingCapabilityRegistry {
  private readonly capabilities: ProcessingCapability[];

  constructor(capabilities: readonly ProcessingCapability[]) {
    this.capabilities = [...capabilities];
  }

  list(): readonly ProcessingCapability[] {
    return this.capabilities;
  }

  findById(id: string): ProcessingCapability | null {
    return this.capabilities.find((capability) => capability.id === id) ?? null;
  }

  /** First available capability that accepts the inspection. */
  resolve(inspection: MediaInspection): ProcessingCapability | null {
    return (
      this.capabilities.find(
        (capability) =>
          capability.status === 'available' && capability.supports(inspection),
      ) ?? null
    );
  }
}

export function createDefaultProcessingRegistry(
  runtime: ProcessingRuntime,
): ProcessingCapabilityRegistry {
  const direct: ProcessingCapability = {
    id: 'native-stream',
    label: 'Direct browser stream',
    status: 'available',
    description:
      'Reads the response body incrementally and writes it to private browser storage. No transcoding or server involvement.',
    supports: (inspection) =>
      inspection.accessible &&
      (inspection.kind === 'video' ||
        inspection.kind === 'audio' ||
        inspection.kind === 'image') &&
      inspection.mime.mimeType !== 'image/svg+xml',
  };

  const ffmpeg: ProcessingCapability = {
    id: 'ffmpeg-wasm',
    label: 'FFmpeg.wasm',
    status: runtime.webAssembly ? 'planned' : 'unavailable',
    description:
      'Optional local remux/transcode adapter. Not bundled in M0: it adds a multi-megabyte worker and needs cross-origin isolation for best performance.',
    unavailableReason: runtime.webAssembly
      ? `Not bundled in M0. SharedArrayBuffer: ${
          runtime.sharedArrayBuffer ? 'available' : 'unavailable'
        }; cross-origin isolated: ${runtime.crossOriginIsolated ? 'yes' : 'no'}.`
      : 'WebAssembly is unavailable in this browser.',
    supports: (inspection) =>
      inspection.kind === 'video' || inspection.kind === 'audio',
  };

  const hls: ProcessingCapability = {
    id: 'hls',
    label: 'HLS segment assembler',
    status: 'planned',
    description:
      'Future adapter for HTTP Live Streaming playlists. Playback may work natively in Safari, but M0 never pretends a playlist is one downloadable file.',
    unavailableReason:
      'Planned for a later milestone. M0 does not join playlist segments or bypass DRM.',
    supports: (inspection) => inspection.playlistFormat === 'hls',
  };

  const dash: ProcessingCapability = {
    id: 'dash',
    label: 'DASH segment assembler',
    status: 'planned',
    description:
      'Future adapter for MPEG-DASH manifests. Requires a player pipeline and segment assembly; neither is part of M0.',
    unavailableReason:
      'Planned for a later milestone. M0 does not join playlist segments or bypass DRM.',
    supports: (inspection) => inspection.playlistFormat === 'dash',
  };

  return new ProcessingCapabilityRegistry([direct, ffmpeg, hls, dash]);
}

/**
 * Chooses an honest outcome for an inspection:
 * - `direct`: bytes can be read and prepared locally,
 * - `preview-only`: the browser may play it, but bytes cannot be downloaded,
 * - `unsupported`: nothing useful can be offered.
 */
export function decideProcessing(
  inspection: MediaInspection,
  registry: ProcessingCapabilityRegistry,
): ProcessingDecision {
  if (inspection.kind === 'page') {
    return {
      mode: 'unsupported',
      capabilityId: null,
      label: 'Web page',
      canPrepare: false,
      reason:
        'This URL is an HTML page. SaveVideos downloads direct media files and does not extract pages.',
      notices: [],
    };
  }

  if (inspection.kind === 'unknown') {
    return {
      mode: 'unsupported',
      capabilityId: null,
      label: 'Unknown file type',
      canPrepare: false,
      reason:
        'The response did not identify a supported media type. SaveVideos will not guess or claim the file is downloadable.',
      notices: [],
    };
  }

  if (inspection.mime.mimeType === 'image/svg+xml') {
    return {
      mode: 'unsupported',
      capabilityId: null,
      label: 'SVG image',
      canPrepare: false,
      reason:
        'SVG can contain active content. SaveVideos does not download or preview SVG for safety.',
      notices: [],
    };
  }

  if (inspection.playlistFormat) {
    const adapter = registry.findById(inspection.playlistFormat);
    const previewable = inspection.playback.supported;
    return {
      mode: previewable ? 'preview-only' : 'unsupported',
      capabilityId: null,
      label: inspection.playlistFormat === 'hls' ? 'HLS playlist' : 'DASH manifest',
      canPrepare: false,
      reason:
        adapter?.unavailableReason ??
        'Playlist assembly is not available in this build.',
      notices: previewable
        ? ['Native playback may work, but no downloadable file can be assembled in M0.']
        : [],
    };
  }

  const capability = inspection.accessible ? registry.resolve(inspection) : null;

  if (capability) {
    return {
      mode: 'direct',
      capabilityId: capability.id,
      label: capability.label,
      canPrepare: true,
      reason: null,
      notices: inspection.playback.supported
        ? []
        : [
            'This browser cannot preview the format, but the bytes can still be prepared and saved for another player.',
          ],
    };
  }

  if (!inspection.accessible) {
    return {
      mode: inspection.playback.supported ? 'preview-only' : 'unsupported',
      capabilityId: null,
      label: inspection.playback.supported ? 'Preview only' : 'Blocked source',
      canPrepare: false,
      reason: inspection.playback.supported
        ? 'The browser can play this URL directly, but the server does not permit reading its bytes for a downloadable file.'
        : 'The source could not be read and this browser cannot preview it either.',
      notices: [],
    };
  }

  return {
    mode: 'unsupported',
    capabilityId: null,
    label: 'No processing path',
    canPrepare: false,
    reason:
      'No available processing capability accepts this source in M0. A planned adapter may support it in a later milestone.',
    notices: [],
  };
}
