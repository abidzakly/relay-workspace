import type { FeatureId } from '@relay/shared';
import type { TourAnchor, TourChapter, TourStep } from './types';

/** A nav page's anchors: the sidebar link in Classic, the scene menu link in Scene (both keyed by route). */
const page = (route: string): TourAnchor => ({ scene: `scene:${route}`, classic: `nav:${route}` });
/** The same element in both modes. */
const both = (id: string): TourAnchor => ({ scene: id, classic: id });

/** Chapter data only: copy lives in the `tour.ts` locale files under `tour.steps.<step id>`. */
const CHAPTERS: TourChapter[] = [
  {
    id: 'around',
    steps: [
      {
        id: 'palette',
        anchor: both('palette'),
        mission: { event: 'palette.open', id: 'palette' },
      },
      { id: 'overview', anchor: page('/overview') },
      {
        id: 'notifications',
        anchor: page('/notifications'),
        mission: { event: 'page:/notifications', id: 'page' },
      },
      { id: 'more' },
    ],
  },
  {
    id: 'code',
    steps: [
      {
        id: 'mrInbox',
        feature: 'mrInbox',
        anchor: page('/mrs'),
        mission: { event: 'page:/mrs', id: 'page' },
      },
      { id: 'codeReview', feature: 'codeReview', anchor: page('/review') },
      { id: 'reviews', feature: 'reviews', anchor: page('/reviews') },
    ],
  },
  {
    id: 'cockpit',
    steps: [
      {
        id: 'cockpit',
        feature: 'cockpit',
        anchor: page('/cockpit'),
        mission: { event: 'page:/cockpit', id: 'page' },
      },
      {
        id: 'composerTask',
        feature: 'cockpit',
        anchor: both('composer'),
        fallback: both('cockpit-new'),
        mission: { event: 'composer.mode', id: 'task' },
      },
      {
        id: 'composerMr',
        feature: 'cockpit',
        anchor: both('composer'),
        fallback: both('cockpit-new'),
        mission: { event: 'composer.mrLink', id: 'mr' },
      },
      { id: 'helpers', feature: 'cockpit' },
    ],
  },
  {
    id: 'ship',
    steps: [
      { id: 'testBench', feature: 'testBench', anchor: page('/test-bench') },
      { id: 'release', feature: 'release', anchor: page('/release') },
      { id: 'pipelines', feature: 'pipelines', anchor: page('/pipelines') },
      { id: 'promote', feature: 'promote', anchor: page('/promote') },
      {
        id: 'builds',
        feature: 'builds',
        anchor: page('/builds'),
        mission: { event: 'page:/builds', id: 'page' },
      },
    ],
  },
  {
    id: 'plan',
    steps: [
      {
        id: 'board',
        feature: 'board',
        anchor: page('/board'),
        mission: { event: 'page:/board', id: 'page' },
      },
      { id: 'sprints', feature: 'sprints', anchor: page('/sprints') },
      { id: 'calendar', feature: 'calendar', anchor: page('/meetings') },
      { id: 'kpi', feature: 'kpi', anchor: page('/kpi') },
      { id: 'syncHealth', feature: 'syncHealth', anchor: page('/sync') },
      { id: 'reader', feature: 'reader', anchor: page('/reader') },
    ],
  },
  {
    id: 'assistant',
    steps: [
      {
        id: 'mute',
        when: 'voiceOn',
        anchor: both('voice-mute'),
        mission: { event: 'voice.mute', id: 'mute' },
      },
      { id: 'voiceSetup', when: 'voiceOff' },
    ],
  },
  { id: 'finish', steps: [{ id: 'setup' }] },
];

export const CHAPTER_IDS = CHAPTERS.map((c) => c.id);

export interface ChapterContext {
  features: Record<string, boolean>;
  /** Features this machine cannot run (`useUnsupported`). */
  unsupported: { has(feature: string): boolean };
  voiceOn: boolean;
}

const keeps = (s: TourStep, c: ChapterContext): boolean => {
  if (s.feature && (!c.features[s.feature as FeatureId] || c.unsupported.has(s.feature)))
    return false;
  if (s.when === 'voiceOn') return c.voiceOn;
  if (s.when === 'voiceOff') return !c.voiceOn;
  return true;
};

/** The chapters to tell right now: steps of switched-off features are dropped, and a chapter with no step left too. */
export function buildChapters(c: ChapterContext): TourChapter[] {
  return CHAPTERS.map((ch) => ({ ...ch, steps: ch.steps.filter((s) => keeps(s, c)) })).filter(
    (ch) => ch.steps.length > 0,
  );
}
