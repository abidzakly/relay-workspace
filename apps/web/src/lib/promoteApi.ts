import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Lane,
  PromoteHead,
  ShipRequest,
  PickOpResult,
  PickPrediction,
  PickResolveRequest,
  PickRun,
  PromoteChain,
  PromoteConfig,
  PromoteConfigResponse,
} from '@relay/shared';
import { get, post, put } from './api';

const enc = encodeURIComponent;

/** `settings.changed` and `ci.pipeline.changed` both concern it: keyed under `ci` so pipeline moves refresh it. */
export const promoteKeys = {
  chain: (repo: string, lane: Lane = 'preprod') => ['ci', repo, 'promote', lane] as const,
  config: (repo: string) => ['promote-config', repo] as const,
};

export function usePromoteChain(repo: string | null, lane: Lane = 'preprod') {
  return useQuery({
    queryKey: promoteKeys.chain(repo ?? '', lane),
    enabled: repo !== null,
    queryFn: ({ signal }) =>
      get<PromoteChain>(`/api/promote/${enc(repo!)}?lane=${lane}`, { signal }),
    staleTime: 30_000,
  });
}

export function usePromoteConfig(repo: string | null) {
  return useQuery({
    queryKey: promoteKeys.config(repo ?? ''),
    enabled: repo !== null,
    queryFn: ({ signal }) =>
      get<PromoteConfigResponse>(`/api/promote/${enc(repo!)}/config`, { signal }),
    staleTime: 5 * 60_000,
  });
}

export function useSavePromoteConfig(repo: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { successToast: 'toast.saved' },
    mutationFn: (config: PromoteConfig) =>
      put<PromoteConfigResponse>(`/api/promote/${enc(repo)}/config`, config),
    onSuccess: (r) => {
      qc.setQueryData(promoteKeys.config(repo), r);
      void qc.invalidateQueries({ queryKey: ['ci', repo, 'promote'] });
    },
  });
}

/** Re-read the chain now, past the server's one-minute cache. */
export function useRefreshChain(repo: string, lane: Lane = 'preprod') {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => get<PromoteChain>(`/api/promote/${enc(repo)}?fresh=1&lane=${lane}`),
    onSuccess: (c) => qc.setQueryData(promoteKeys.chain(repo, lane), c),
  });
}

// ───────────── the pick run ─────────────

export const runKeys = {
  run: (repo: string, lane: Lane = 'preprod') => ['ci', repo, 'run', lane] as const,
  head: (repo: string, lane: Lane) => ['ci', repo, 'run-head', lane] as const,
  predict: (repo: string, lane: Lane, iids: readonly number[]) =>
    ['promote-predict', repo, lane, ...iids] as const,
};

export function usePickRun(repo: string | null, lane: Lane = 'preprod') {
  return useQuery({
    queryKey: runKeys.run(repo ?? '', lane),
    enabled: repo !== null,
    queryFn: ({ signal }) =>
      get<{ run: PickRun | null }>(`/api/promote/${enc(repo!)}/run?lane=${lane}`, { signal }),
    // `promote.changed` refreshes it; while it moves, read anyway in case an event is missed.
    refetchInterval: (q) => {
      const s = q.state.data?.run?.status;
      return s === 'running' || s === 'pushing' ? 3000 : false;
    },
  });
}

export function usePredict(repo: string | null, iids: readonly number[], lane: Lane = 'preprod') {
  return useQuery({
    queryKey: runKeys.predict(repo ?? '', lane, iids),
    enabled: repo !== null && iids.length > 0,
    queryFn: () =>
      post<{ items: PickPrediction[] }>(`/api/promote/${enc(repo!)}/predict?lane=${lane}`, {
        iids,
      }),
    staleTime: 2 * 60_000,
    placeholderData: (prev) => prev,
  });
}

export function useStartPick(repo: string, lane: Lane = 'preprod') {
  const qc = useQueryClient();
  return useMutation({
    meta: { successToast: 'toast.actions.pickStarted' },
    mutationFn: ({ iids, version }: { iids: number[]; version?: string }) =>
      post<{ run: PickRun }>(`/api/promote/${enc(repo)}/run?lane=${lane}`, { iids, version }),
    onSuccess: (r) => qc.setQueryData(runKeys.run(repo, lane), r),
  });
}

export function useResolvePick(repo: string, lane: Lane = 'preprod') {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: PickResolveRequest) =>
      post<{ run: PickRun; sessionId?: string; workspaceId?: string }>(
        `/api/promote/${enc(repo)}/run/resolve?lane=${lane}`,
        req,
      ),
    onSuccess: (r) => qc.setQueryData(runKeys.run(repo, lane), { run: r.run }),
  });
}

export function useDismissPick(repo: string, lane: Lane = 'preprod') {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => post<{ run: null }>(`/api/promote/${enc(repo)}/run/dismiss?lane=${lane}`, {}),
    onSuccess: () => {
      qc.setQueryData(runKeys.run(repo, lane), { run: null });
      void qc.invalidateQueries({ queryKey: promoteKeys.chain(repo, lane) });
    },
  });
}

export function useConflictFile(repo: string, path: string | null, lane: Lane = 'preprod') {
  return useQuery({
    queryKey: ['promote-file', repo, lane, path],
    enabled: path !== null,
    queryFn: ({ signal }) =>
      get<PickOpResult>(`/api/promote/${enc(repo)}/run/file?path=${enc(path!)}&lane=${lane}`, {
        signal,
      }),
  });
}

export function useStartRelease(repo: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { successToast: 'toast.actions.releaseStarted' },
    mutationFn: (version?: string) =>
      post<{ run: PickRun }>(`/api/promote/${enc(repo)}/release`, { version }),
    onSuccess: (r) => qc.setQueryData(runKeys.run(repo), r),
  });
}

export function useStartPromoteMerge(repo: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { successToast: 'toast.actions.promoteMergeStarted' },
    mutationFn: (version?: string) =>
      post<{ run: PickRun }>(`/api/promote/${enc(repo)}/promote-merge`, { version }),
    onSuccess: (r) => qc.setQueryData(runKeys.run(repo, 'prod'), r),
  });
}

/** "Merge now" on the run's MR. */
export function useMergeRunMr(repo: string, lane: Lane) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      post<{ run: PickRun }>(`/api/promote/${enc(repo)}/run/merge?lane=${lane}`, {}),
    onSuccess: (r) => {
      qc.setQueryData(runKeys.run(repo, lane), r);
      void qc.invalidateQueries({ queryKey: runKeys.head(repo, lane) });
    },
  });
}

/** The target branch's newest commit: what a pipeline or build starts from. */
export function useRunHead(repo: string, lane: Lane, enabled: boolean) {
  return useQuery({
    queryKey: runKeys.head(repo, lane),
    enabled,
    queryFn: ({ signal }) =>
      get<{ head: PromoteHead }>(`/api/promote/${enc(repo)}/run/head?lane=${lane}`, { signal }),
    refetchInterval: (q) => (q.state.data?.head.containsMerge === false ? 3000 : false),
  });
}

export function useShip(repo: string, lane: Lane) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: ShipRequest) =>
      post<{ run: PickRun | null }>(`/api/promote/${enc(repo)}/run/ship?lane=${lane}`, req),
    onSuccess: (r) => {
      if (r.run) qc.setQueryData(runKeys.run(repo, lane), r);
      void qc.invalidateQueries({ queryKey: runKeys.head(repo, lane) });
    },
  });
}
