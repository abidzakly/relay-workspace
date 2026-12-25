import { z } from 'zod';
import type { NotificationEvent } from './config';

/**
 * Jarvis's background reports: a notification the Notifier qualified, said aloud by one open tab without being asked.
 * The server sends `jarvis.report` (see `events.ts`); the tab turns it into one short line (`apps/web/src/voice/reportLines.ts`).
 */

/** How the thing reported went, for the spoken line. */
export const JARVIS_REPORT_OUTCOMES = ['needs', 'done', 'passed', 'failed', 'stopped'] as const;
export const JarvisReportOutcomeSchema = z.enum(JARVIS_REPORT_OUTCOMES);
export type JarvisReportOutcome = z.infer<typeof JarvisReportOutcomeSchema>;

/** What the spoken line names (a chat title, a repo and branch, an MR) and how it went. */
export const JarvisReportSaySchema = z.object({
  name: z.string().max(200),
  /** Who did it (an approver, a commenter), when the news is someone's action. */
  who: z.string().max(80).optional(),
  outcome: JarvisReportOutcomeSchema.optional(),
});
export type JarvisReportSay = z.infer<typeof JarvisReportSaySchema>;

/** Off until switched on: the next-day and morning meeting notices are not news worth interrupting for. */
export const JARVIS_REPORTS_OFF_BY_DEFAULT: readonly NotificationEvent[] = [
  'meetingTomorrow',
  'meetingDay',
];

/** The groups of report switches in Settings → Jarvis, in order. Every notification event is in exactly one. */
export const JARVIS_REPORT_GROUPS = {
  chats: ['agentDone', 'chatUnmerged'],
  builds: ['buildFinished', 'buildDone', 'pipelineFailed', 'pipelinePassed'],
  mrs: ['approved', 'merged', 'comment', 'reply', 'reviewRequested'],
  meetings: ['meetingStarted', 'meetingTomorrow', 'meetingDay'],
  housekeeping: ['slaWarn', 'slaBreach', 'mismatch', 'readyForMr'],
} as const satisfies Record<string, readonly NotificationEvent[]>;
export type JarvisReportGroup = keyof typeof JARVIS_REPORT_GROUPS;

/** A chat or MR Jarvis was asked to keep quiet about ("quiet about the login chat"), until `until`. */
export const JarvisQuietSchema = z.object({
  /** `session:<id>` or `mr:<repoId>:<iid>` (see `jarvisQuietKey`). */
  key: z.string().max(200),
  /** What the user calls it: the chat title, or "repo !iid title". */
  label: z.string().max(200),
  until: z.number().int(),
});
export type JarvisQuiet = z.infer<typeof JarvisQuietSchema>;

/** Longest a quiet lasts: it ends by itself a day later. */
export const JARVIS_QUIET_MAX_MS = 24 * 60 * 60 * 1000;

/** The quiet key of a notification's subject, or null when it is about neither a chat nor an MR. */
export function jarvisQuietKey(
  subject:
    | { kind: 'session'; sessionId: string }
    | { kind: 'mr'; repoId: string; iid: number }
    | { kind: string }
    | null,
): string | null {
  if (!subject) return null;
  if (subject.kind === 'session' && 'sessionId' in subject) return `session:${subject.sessionId}`;
  if (subject.kind === 'mr' && 'repoId' in subject && 'iid' in subject)
    return `mr:${subject.repoId}:${subject.iid}`;
  return null;
}
