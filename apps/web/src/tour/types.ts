import type { FeatureId } from '@relay/shared';
import type { HomeMode } from '@/store/ui';

/** A spotlight target, one id per home mode (the DOM scene menu in Scene, the sidebar and pages in Classic). */
export interface TourAnchor {
  scene: string;
  classic: string;
}

/** What a step asks the user to do before "Next" lights up. Detected from real UI events, never forced. */
export interface TourMission {
  /** The event name components emit on the tour bus, e.g. `palette.open`. */
  event: string;
  /** Reward dedupe key suffix: `tour:<chapter>:<mission>`. */
  id: string;
}

export interface TourStep {
  id: string;
  /** No anchor = a centred card. */
  anchor?: TourAnchor;
  /** Looked for when the anchor is not on screen (the composer exists only inside a chat). */
  fallback?: TourAnchor;
  mission?: TourMission;
  /** Left out while this feature is switched off (or unsupported on this machine). */
  feature?: FeatureId;
  /** Only while the voice assistant is on (`voiceOn`) or off (`voiceOff`). */
  when?: 'voiceOn' | 'voiceOff';
}

export interface TourChapter {
  id: string;
  steps: TourStep[];
}

export type { HomeMode };
