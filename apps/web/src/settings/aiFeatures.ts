import { AI_TEMPLATES, type AiTemplate } from '@relay/shared';

/** The place each AI feature runs, as a key of `aiTiers.groups`. */
export type AiFeatureGroup =
  'reviewDeck' | 'createMr' | 'cockpit' | 'bulkStart' | 'mrThreads' | 'codeReview';

const GROUP_OF: Record<AiTemplate, AiFeatureGroup> = {
  triage: 'reviewDeck',
  'quiz-cards': 'reviewDeck',
  'explain-hunk': 'reviewDeck',
  'grade-teachback': 'reviewDeck',
  'request-change': 'reviewDeck',
  'request-change-batch': 'reviewDeck',
  'mr-summary': 'createMr',
  'mr-chat': 'createMr',
  'turn-summary': 'cockpit',
  'base-suggest': 'cockpit',
  'stack-suggest': 'bulkStart',
  'explain-thread': 'mrThreads',
  'explain-thread-chat': 'mrThreads',
  'commit-message': 'createMr',
  'explain-change-chat': 'codeReview',
  'propose-change': 'codeReview',
};

/**
 * The AI features grouped by the place they run, groups in order of their first feature, features in template order.
 * Names come from `aiTiers.groups` and `aiTiers.feature` in the locale files.
 */
export function aiFeatureGroups(): { group: AiFeatureGroup; features: AiTemplate[] }[] {
  const groups = new Map<AiFeatureGroup, AiTemplate[]>();
  for (const key of AI_TEMPLATES) {
    const g = GROUP_OF[key];
    groups.set(g, [...(groups.get(g) ?? []), key]);
  }
  return [...groups].map(([group, features]) => ({ group, features }));
}
