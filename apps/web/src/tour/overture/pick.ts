import type { QualityTier } from '@/workspace/environment/quality';

export type OvertureKind = 'card' | 'workspace';

/**
 * Which overture plays: the flight through the Living Workspace, or the calm 2D card when the machine cannot or
 * should not animate it (no WebGL, reduced motion or Lightweight mode, a weak machine).
 */
export function pickOverture(i: {
  webgl: boolean;
  still: boolean;
  tier: QualityTier;
}): OvertureKind {
  return !i.webgl || i.still || i.tier === 'low' ? 'card' : 'workspace';
}
