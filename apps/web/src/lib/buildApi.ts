import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toBase64 } from './base64';
import type {
  BuildChatAnswer,
  BuildFileEdit,
  BuildFixBranchResult,
  BuildQuickFix,
  BuildChatRequest,
  BuildDiagnosis,
  BuildFixSessionResult,
  BuildList,
  Json,
  BuildPreviewRequest,
  PreviewCandidates,
  BuildStartRequest,
  BuildView,
  ShareRequest,
  ShareResult,
  SigningStatus,
} from '@relay/shared';
import { get, post } from './api';
import { useFallbackPollMs } from './sseState';
import { i18n } from '@/i18n';
import { jobToast, unlessDryRun } from './actionToasts';

/** `job.updated` invalidates this root (`lib/sse.ts`), so queue and history follow every change. */
export const buildKeys = { root: ['builds'] as const };

export function useBuilds() {
  const pollMs = useFallbackPollMs();
  return useQuery({
    queryKey: buildKeys.root,
    queryFn: ({ signal }) => get<BuildList>('/api/builds', { signal }),
    refetchInterval: pollMs,
  });
}

export function useStartBuild() {
  const qc = useQueryClient();
  return useMutation({
    meta: { successToast: jobToast(() => i18n.t('toast.actions.buildStarted')) },
    mutationFn: (body: BuildStartRequest) => post<BuildView>('/api/builds', body),
    onSettled: () => qc.invalidateQueries({ queryKey: buildKeys.root }),
  });
}

export function useCancelBuild() {
  const qc = useQueryClient();
  return useMutation({
    meta: { successToast: jobToast(() => i18n.t('toast.actions.buildCancelled')) },
    mutationFn: (jobId: string) =>
      post<BuildView>(`/api/builds/${encodeURIComponent(jobId)}/cancel`, {}),
    onSettled: () => qc.invalidateQueries({ queryKey: buildKeys.root }),
  });
}

/** Answers once started. Progress and the end arrive through the bus, as a refetch of the list. */
export function useUploadBuild() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) =>
      post<BuildView>(`/api/builds/${encodeURIComponent(jobId)}/upload`, {}),
    onSettled: () => qc.invalidateQueries({ queryKey: buildKeys.root }),
  });
}

const signingPath = (repo: string) => `/api/builds/signing/${encodeURIComponent(repo)}`;

/** Read when asked for, not kept: the files can change on disk at any time. */
export function useSigningStatus(repo: string, enabled: boolean) {
  return useQuery({
    queryKey: [...buildKeys.root, 'signing', repo],
    queryFn: ({ signal }) => get<SigningStatus>(signingPath(repo), { signal }),
    enabled,
    staleTime: 0,
  });
}

/** The properties file goes first, since it tells the server what the keystore is called. */
export function useUploadSigningFiles(repo: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (files: readonly File[]) => {
      const ordered = [...files].sort(
        (a, b) => Number(b.name.endsWith('.properties')) - Number(a.name.endsWith('.properties')),
      );
      for (const file of ordered) {
        await post<SigningStatus>(signingPath(repo), {
          fileName: file.name,
          contentBase64: await toBase64(file),
        });
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: [...buildKeys.root, 'signing', repo] }),
  });
}

export function useShareBuild() {
  return useMutation({
    mutationFn: ({ jobId, ...body }: ShareRequest & { jobId: string }) =>
      post<ShareResult>(`/api/share/${encodeURIComponent(jobId)}`, body),
  });
}

/** The open MRs of a repo in merge order. Read when the dialog opens: MRs change under it. */
export function usePreviewCandidates(repo: string, enabled: boolean) {
  return useQuery({
    queryKey: [...buildKeys.root, 'preview', repo],
    queryFn: ({ signal }) =>
      get<PreviewCandidates>(`/api/builds/preview/${encodeURIComponent(repo)}`, { signal }),
    enabled,
    staleTime: 0,
  });
}

export function useStartPreviewBuild() {
  const qc = useQueryClient();
  return useMutation({
    meta: { successToast: jobToast(() => i18n.t('toast.actions.previewBuildStarted')) },
    mutationFn: (body: BuildPreviewRequest) => post<BuildView>('/api/builds/preview', body),
    onSettled: () => qc.invalidateQueries({ queryKey: buildKeys.root }),
  });
}

// ───────────── Analyze with AI (failed builds) ─────────────

const jobPath = (jobId: string, rest: string) => `/api/builds/${encodeURIComponent(jobId)}/${rest}`;

/** The build list only (its jobs carry the kept AI answers in `state`), not the queries under it. */
const refreshList = (qc: ReturnType<typeof useQueryClient>) =>
  qc.invalidateQueries({ queryKey: buildKeys.root, exact: true });

/**
 * The diagnosis of a failed build. Asked for on a click, then kept on the job by the server, so a reload shows the
 * same answer. `kept` is the one the build list already carries (`state.aiDiagnosis`): no request for it.
 */
export function useBuildDiagnosis(jobId: string, enabled: boolean, kept?: BuildDiagnosis | null) {
  return useQuery({
    queryKey: [...buildKeys.root, 'diagnosis', jobId],
    queryFn: () => post<BuildDiagnosis>(jobPath(jobId, 'diagnose'), {}),
    ...(kept ? { initialData: kept } : {}),
    enabled,
    staleTime: Infinity,
    retry: false,
  });
}

/** "Ask again": a fresh answer, replacing the kept one (and its chat). */
export function useRediagnoseBuild(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => post<BuildDiagnosis>(jobPath(jobId, 'diagnose'), { fresh: true }),
    onSuccess: (d) => {
      qc.setQueryData([...buildKeys.root, 'diagnosis', jobId], d);
      // The list's copy of the job now has the new answer and no chat, before the refetch lands.
      qc.setQueryData<BuildList>(buildKeys.root, (list) =>
        list
          ? {
              ...list,
              items: list.items.map((v) =>
                v.job.id === jobId
                  ? {
                      ...v,
                      job: {
                        ...v.job,
                        state: { ...v.job.state, aiDiagnosis: d as unknown as Json, aiChat: [] },
                      },
                    }
                  : v,
              ),
            }
          : list,
      );
      void refreshList(qc);
    },
  });
}

/** A follow-up question. The server keeps the turns on the job. */
export function useBuildChat(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: BuildChatRequest) =>
      post<BuildChatAnswer>(jobPath(jobId, 'diagnose/chat'), body),
    onSuccess: () => void refreshList(qc),
  });
}

/** Retry, or a QA preview without some MRs. Answers with the new job. */
export function useRebuild(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (without: number[] | null) =>
      without
        ? post<{ jobId: string }>(jobPath(jobId, 'rebuild-without'), { iids: without })
        : post<{ jobId: string }>(jobPath(jobId, 'retry'), {}),
    onSettled: () => qc.invalidateQueries({ queryKey: buildKeys.root }),
  });
}

/** "Fix in Cockpit": an agent session on the MR's branch, or on a new fix branch from the base. */
export function useBuildFixSession(jobId: string) {
  return useMutation({
    mutationFn: (mrIid: number | null) =>
      post<BuildFixSessionResult>(jobPath(jobId, 'fix-session'), mrIid ? { mrIid } : {}),
  });
}

/** QA preview: AI fixes the preview locally (conflicts, or a small code fix), and the same preview builds again. */
export function useAiRetryBuild(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => post<{ jobId: string }>(jobPath(jobId, 'ai-retry'), {}),
    onSettled: () => qc.invalidateQueries({ queryKey: buildKeys.root }),
  });
}

/** A Cockpit session that brings a preview's AI fix to the MR's own branch. */
export function useCarryToMr(jobId: string) {
  return useMutation({
    mutationFn: (iid: number) =>
      post<BuildFixSessionResult>(jobPath(jobId, 'carry-to-mr'), { iid }),
  });
}

/**
 * A small fix for a failed build of the base: edits, and each file before and after, for the preview. Kept on the job
 * by the server; `fresh` asks the AI again.
 */
export function useProposeQuickFix(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (fresh: boolean) =>
      post<BuildQuickFix>(jobPath(jobId, 'quickfix'), fresh ? { fresh: true } : {}),
    onSuccess: () => void refreshList(qc),
  });
}

/** "Discard": the kept proposal is dropped. */
export function useDiscardQuickFix(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => post<{ ok: true }>(jobPath(jobId, 'quickfix/discard'), {}),
    onSettled: () => void refreshList(qc),
  });
}

/** "Approve & verify": the base plus the fix, built before anything is pushed. Answers with the verify job. */
export function useVerifyQuickFix(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (edits: BuildFileEdit[]) =>
      post<{ jobId: string }>(jobPath(jobId, 'quickfix/verify'), { edits }),
    onSettled: () => qc.invalidateQueries({ queryKey: buildKeys.root }),
  });
}

/** After the verify build passed: the fix as one commit on a new branch. Called with the verify job's id. */
export function usePushFixBranch() {
  return useMutation({
    meta: {
      successToast: unlessDryRun<BuildFixBranchResult>((r) =>
        i18n.t('toast.actions.fixPushed', { branch: r.branch }),
      ),
    },
    mutationFn: ({ verifyJobId, message }: { verifyJobId: string; message: string }) =>
      post<BuildFixBranchResult>(jobPath(verifyJobId, 'quickfix/branch'), { message }),
  });
}
