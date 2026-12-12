import type { MediaInspection } from '../inspection/types';

export type ProcessingStatus = 'available' | 'unavailable' | 'planned';

export interface ProcessingCapability {
  readonly id: string;
  readonly label: string;
  readonly status: ProcessingStatus;
  readonly description: string;
  readonly unavailableReason?: string;
  supports(inspection: MediaInspection): boolean;
}

export type ProcessingMode = 'direct' | 'preview-only' | 'unsupported';

export interface ProcessingDecision {
  readonly mode: ProcessingMode;
  readonly capabilityId: string | null;
  readonly label: string;
  readonly canPrepare: boolean;
  readonly reason: string | null;
  readonly notices: readonly string[];
}
