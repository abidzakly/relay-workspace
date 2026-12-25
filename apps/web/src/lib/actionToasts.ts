import type {
  BranchBulkDeleteResult,
  BranchDeleteResult,
  ConnectionTestResult,
} from '@relay/shared';
import { jobToastId } from '@/components/toast/notificationToast';
import { i18n } from '@/i18n';
import type { SuccessToast, ToastSay } from './queryClient';

/**
 * The success toasts the API hooks hand to `meta.successToast`. Each is a function of the server's answer, so a dry
 * run stays quiet (the page already says "simulated") and a partial result says what did not go through.
 */

/** Types the answer and the variables for a `meta.successToast` function. */
export const onDone = <D, V = unknown>(fn: (data: D, variables: V) => ToastSay | null) =>
  fn as SuccessToast;

/** A write that may only have been simulated (`dryRun`): quiet then, `text` otherwise. */
export const unlessDryRun = <D extends { dryRun: boolean }, V = unknown>(
  text: (data: D, variables: V) => ToastSay,
) => onDone<D, V>((d, v) => (d.dryRun ? null : text(d, v)));

/** A job that was started or stopped: its toast is the one the job's later news updates in place. */
export const jobToast = (title: () => string) =>
  onDone<{ job: { id: string } }>((d) => ({
    type: 'info',
    title: title(),
    id: jobToastId(d.job.id),
  }));

/** A connection test: green when every check passed (warnings are fine), red with the failure count otherwise. */
export const connectionTested = onDone<ConnectionTestResult>((r) =>
  r.ok
    ? { title: i18n.t('toast.actions.testPassed') }
    : {
        type: 'error',
        title: i18n.t('toast.actions.testFailed'),
        description: i18n.t('toast.actions.testFailedDetail', { count: r.summary.fail }),
      },
);

const deleteFailed = (r: BranchDeleteResult) =>
  r.local.state === 'failed' || r.remote.state === 'failed';
const deleteSimulated = (r: BranchDeleteResult) =>
  r.local.state === 'simulated' || r.remote.state === 'simulated';

export const branchDeleted = onDone<BranchDeleteResult, { branch: string }>((r, v) => {
  if (deleteSimulated(r)) return null;
  if (deleteFailed(r)) {
    return {
      type: 'warning',
      title: i18n.t('toast.actions.branchDeletePartial', { branch: v.branch }),
    };
  }
  return i18n.t('toast.actions.branchDeleted', { branch: v.branch });
});

export const branchesDeleted = onDone<BranchBulkDeleteResult>((r) => {
  const done = r.items.filter((i) => i.state === 'done' && i.result && !deleteFailed(i.result));
  if (done.length > 0 && done.every((i) => i.result && deleteSimulated(i.result))) return null;
  const missed = r.items.length - done.length;
  if (done.length === 0)
    return { type: 'error', title: i18n.t('toast.actions.branchesNoneDeleted') };
  if (missed > 0) {
    return {
      type: 'warning',
      title: i18n.t('toast.actions.branchesDeleted', { count: done.length }),
      description: i18n.t('toast.actions.branchesMissed', { count: missed }),
    };
  }
  return i18n.t('toast.actions.branchesDeleted', { count: done.length });
});
