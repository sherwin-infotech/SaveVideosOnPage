import type { BadgeVariant } from '@/shared/ui/Badge';
import type { DownloaderPhase } from '../download-session-state';

export interface PhasePresentation {
  readonly label: string;
  readonly variant: BadgeVariant;
  readonly description: string;
}

const PHASES: Record<DownloaderPhase, PhasePresentation> = {
  idle: {
    label: 'Idle',
    variant: 'neutral',
    description: 'Waiting for a direct media URL.',
  },
  inspecting: {
    label: 'Inspecting',
    variant: 'info',
    description: 'Reading headers, access rules and browser capabilities.',
  },
  unsupported: {
    label: 'Unsupported source',
    variant: 'danger',
    description: 'No safe processing path is available for this source.',
  },
  'preview-ready': {
    label: 'Preview available',
    variant: 'brand',
    description: 'The source can be previewed. Preparation may be manual or preview-only.',
  },
  buffering: {
    label: 'Buffering',
    variant: 'info',
    description: 'Streaming bytes into private browser storage.',
  },
  preparing: {
    label: 'Preparing file',
    variant: 'brand',
    description: 'Closing storage and verifying the complete file.',
  },
  ready: {
    label: 'Ready to download',
    variant: 'success',
    description: 'A complete file is prepared locally.',
  },
  downloading: {
    label: 'Downloading',
    variant: 'info',
    description: 'Handing the prepared file to your device.',
  },
  completed: {
    label: 'Completed',
    variant: 'success',
    description: 'The download was handed off or saved.',
  },
  cancelled: {
    label: 'Cancelled',
    variant: 'warning',
    description: 'The operation stopped and temporary data was removed.',
  },
  failed: {
    label: 'Failed',
    variant: 'danger',
    description: 'The operation could not complete. Details and recovery are below.',
  },
};

export function phasePresentation(phase: DownloaderPhase): PhasePresentation {
  return PHASES[phase];
}

export function storageLabel(kind: string | null | undefined): string {
  switch (kind) {
    case 'opfs':
      return 'OPFS (disk-backed)';
    case 'indexeddb':
      return 'IndexedDB (chunked)';
    case 'memory':
      return 'Memory (limited)';
    default:
      return 'Not selected';
  }
}
