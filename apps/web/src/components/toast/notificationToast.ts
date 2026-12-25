import type { AppEvent, NotificationEvent } from '@relay/shared';
import type { ToastInput, ToastType } from './store';

/**
 * A server notification (the `notification` event) as a toast. The title and body are the server's own text (the
 * same words as the push and the inbox), so they are not translated here. The type follows what the news means:
 * a failure stays until dismissed, a warning lingers, good news is green.
 */

type NotificationAppEvent = Extract<AppEvent, { type: 'notification' }>;

const TYPE_BY_EVENT: Record<NotificationEvent, ToastType> = {
  pipelineFailed: 'error',
  slaBreach: 'error',
  slaWarn: 'warning',
  mismatch: 'warning',
  chatUnmerged: 'warning',
  approved: 'success',
  merged: 'success',
  buildDone: 'success',
  comment: 'info',
  reply: 'info',
  readyForMr: 'info',
  agentDone: 'info',
  meetingStarted: 'info',
  meetingTomorrow: 'info',
  meetingDay: 'info',
  reviewRequested: 'info',
  buildFinished: 'info',
  pipelinePassed: 'success',
};

export const notificationToastType = (event: NotificationEvent): ToastType => TYPE_BY_EVENT[event];

/**
 * News that stays out of the toasts: a Cockpit agent ending its turn fires after every turn, and the Cockpit already
 * shows it (the session's dot, the inbox, the push). It still reaches the push and the inbox.
 */
const NO_TOAST: ReadonlySet<NotificationEvent> = new Set(['agentDone']);

export const notificationShowsToast = (event: NotificationEvent): boolean => !NO_TOAST.has(event);

/** The toast id a job's news shares, so a later word on the same job updates its toast in place. */
export const jobToastId = (jobId: string) => `job:${jobId}`;

/** `uploaded:<jobId>` (a build's APK reached Drive) belongs to that build's toast. */
function toastIdForTag(tag: string | undefined): string | undefined {
  const m = tag ? /^uploaded:(.+)$/.exec(tag) : null;
  return m?.[1] ? jobToastId(m[1]) : undefined;
}

export function notificationToast(
  e: NotificationAppEvent,
  open: { label: string; onClick: (url: string) => void },
): ToastInput {
  const url = e.url;
  const id = toastIdForTag(e.tag);
  return {
    type: notificationToastType(e.event),
    title: e.title,
    ...(e.body ? { description: e.body } : {}),
    ...(url ? { action: { label: open.label, onClick: () => open.onClick(url) } } : {}),
    ...(id ? { id } : {}),
  };
}
