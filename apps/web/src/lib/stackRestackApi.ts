import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post, put } from './api';
import { mrKeys } from './mrApi';

/** Restack of stacked MRs whose parent got new pushes (server `stackRestack.ts`). */

export type RestackOutcome =
  | {
      status: 'done';
      dryRun: boolean;
      restacked: { iid: number; branch: string; oldHead: string; newHead: string }[];
    }
  | { status: 'nothing' }
  | {
      status: 'conflict';
      branch: string;
      conflicts: string[];
      /** The rebase was clean, but dart analyze found errors it introduced. */
      analysis?: { errors: string[] } | null;
      message: string;
    };

const path = (repo: string, iid: number) => `/api/mrs/${encodeURIComponent(repo)}/${iid}/restack`;
const settingsKey = ['mrs', 'restack', 'settings'] as const;

/** Restack the moved children of parent `iid`. */
export function useRestack(repo: string) {
  const qc = useQueryClient();
  return useMutation<RestackOutcome, Error, number>({
    mutationFn: (parentIid) => post<RestackOutcome>(path(repo, parentIid)),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: mrKeys.detailRoot });
      void qc.invalidateQueries({ queryKey: mrKeys.inboxRoot });
    },
  });
}

/** An agent session that restacks child `iid` by hand (plan mode); `notes` = what the user wants it to read first. */
export function useRestackWithAi(repo: string, iid: number) {
  return useMutation<
    { workspaceId: string; sessionId: string; branch: string },
    Error,
    { notes?: string }
  >({
    mutationFn: (body) => post(`${path(repo, iid)}/ai`, body),
  });
}

export function useAutoRestack() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: settingsKey,
    queryFn: () => get<{ auto: boolean }>('/api/mrs/restack/settings'),
  });
  const m = useMutation<{ auto: boolean }, Error, boolean>({
    mutationFn: (auto) => put<{ auto: boolean }>('/api/mrs/restack/settings', { auto }),
    onSuccess: (r) => qc.setQueryData(settingsKey, r),
  });
  return { auto: q.data?.auto ?? false, loading: q.isLoading, set: m };
}

/** Where a restack resolved by hand stands (server `restackManualOps.ts`). */
export interface RestackManualState {
  state: 'idle' | 'conflict' | 'done' | 'pushed';
  branch: string;
  onto: string | null;
  path: string | null;
  files: string[];
  commit: { sha: string; subject: string } | null;
  step: { n: number; of: number } | null;
  empty: boolean;
  tip: string | null;
  head: string | null;
  /** `done`: the worktree has uncommitted edits (fixes made in the user's editor). */
  dirty?: boolean;
  /** The last dart analyze of this head; null = not checked yet, or not a Flutter project. */
  analysis?: { ok: boolean; errors: string[]; at: number } | null;
  show?: {
    base: string | null;
    ours: string | null;
    theirs: string | null;
    working: string | null;
  };
  restackedAbove?: RestackOutcome | null;
}

export type RestackManualAction =
  | {
      action: 'start' | 'status' | 'continue' | 'skip' | 'abort' | 'push' | 'check' | 'commitFix';
    }
  | { action: 'show' | 'resolved'; file: string }
  | { action: 'take'; file: string; side: 'ours' | 'theirs' }
  | { action: 'save'; file: string; content: string };

const manualKey = (repo: string, iid: number) => ['mrs', 'restack', 'manual', repo, iid] as const;

/** The restack of MR `iid` resolved by hand: its state, kept in the query cache after each step. */
export function useRestackManual(repo: string, iid: number) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: manualKey(repo, iid),
    queryFn: () => post<RestackManualState>(`${path(repo, iid)}/manual`, { action: 'status' }),
    refetchOnWindowFocus: true,
  });
  const step = useMutation<RestackManualState, Error, RestackManualAction>({
    mutationFn: (a) => post<RestackManualState>(`${path(repo, iid)}/manual`, a),
    onSuccess: (r, a) => {
      if (a.action !== 'show') qc.setQueryData(manualKey(repo, iid), { ...r, show: undefined });
      if (a.action === 'push' || a.action === 'abort') {
        void qc.invalidateQueries({ queryKey: mrKeys.detailRoot });
        void qc.invalidateQueries({ queryKey: mrKeys.inboxRoot });
      }
    },
  });
  return { state: q.data, loading: q.isPending, error: q.error, step };
}

/** The sides of one conflicted file. */
export function useRestackFile(repo: string, iid: number, file: string | null, rev: number) {
  return useQuery({
    queryKey: [...manualKey(repo, iid), 'file', file, rev],
    enabled: file !== null,
    queryFn: () =>
      post<RestackManualState>(`${path(repo, iid)}/manual`, { action: 'show', file }).then(
        (r) => r.show ?? null,
      ),
  });
}
