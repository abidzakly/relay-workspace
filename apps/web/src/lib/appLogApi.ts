import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LogFindingDraft } from '@relay/shared';
import { get, post } from './api';
import { sessionKeys } from './sessionApi';

/** AI help on an app run's log (server: `services/testBench/appLogHelp.ts`). */

export interface BenchRef {
  repo: string;
  branch: string;
}

const e = encodeURIComponent;

/** "Fix with AI": the failed run to the workspace's coding agent. */
export function useLogFix(runId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (bench: BenchRef | null) =>
      post<{ workspaceId: string; sessionId: string }>(
        `/api/cockpit/sessions/${e(runId)}/log-fix`,
        bench ? { bench } : {},
      ),
    onSuccess: () => void qc.invalidateQueries({ queryKey: sessionKeys.list }),
  });
}

/** "Add as finding": an AI draft of a finding from the errors. Nothing is saved. */
export function useLogFindingDraft(runId: string) {
  return useMutation({
    mutationFn: (bench: BenchRef) =>
      post<LogFindingDraft>(`/api/cockpit/sessions/${e(runId)}/log-finding-draft`, bench),
  });
}

/** "Run again": the same run as a new session. */
export function useRerun(runId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => post<{ sessionId: string }>(`/api/cockpit/sessions/${e(runId)}/rerun`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: sessionKeys.list }),
  });
}

/** Whether the branch has a Test Bench card, without opening the bench. */
export function useHasBenchCard(bench: BenchRef | null) {
  return useQuery({
    queryKey: ['cockpit', 'log-bench', bench?.repo ?? '', bench?.branch ?? ''],
    queryFn: () =>
      get<{ card: boolean }>(
        `/api/cockpit/log-bench?repo=${e(bench!.repo)}&branch=${e(bench!.branch)}`,
      ),
    enabled: !!bench,
    staleTime: 60_000,
  });
}

const AUTO_RERUN = 'cockpit:log-fix:auto-rerun';

/** "Run again when the agent finishes": on unless turned off in this browser. */
export function readAutoRerun(): boolean {
  try {
    return localStorage.getItem(AUTO_RERUN) !== '0';
  } catch {
    return true;
  }
}
export function saveAutoRerun(on: boolean): void {
  try {
    localStorage.setItem(AUTO_RERUN, on ? '1' : '0');
  } catch {
    /* private mode: it still applies to this run */
  }
}
