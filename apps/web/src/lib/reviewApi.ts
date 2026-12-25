import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BranchList,
  CompareReview,
  MrApproveResult,
  MrFileTexts,
  MrReplyResult,
  MrResolveResult,
  MrReview,
  ReviewCommentResult,
  ReviewDiscussion,
  ReviewPosition,
  ResolveSymbolResult,
  ReviewScopeMode,
} from '@relay/shared';
import type { ViewerSource } from '@/review/viewer/store';
import { get, post } from './api';
import { mrKeys } from './mrApi';
import { i18n } from '@/i18n';
import { unlessDryRun } from './actionToasts';

/**
 * Code Reviewer data. The MR review hangs off the MR detail key (`['mr', repo, iid, 'review']`), so the existing
 * SSE invalidation (`mrs.changed`) refreshes it when someone pushes or comments.
 */
export const reviewKeys = {
  /** Prefix of both scopes (own / full): writes patch and refresh every scope of the MR. */
  mr: (repo: string, iid: number) => [...mrKeys.detail(repo, iid), 'review'] as const,
  mrScope: (repo: string, iid: number, scope: ReviewScopeMode) =>
    [...reviewKeys.mr(repo, iid), scope] as const,
  compare: (repo: string, from: string, to: string, scope: ReviewScopeMode = 'own') =>
    ['review', 'compare', repo, from, to, scope] as const,
  branches: (repo: string, search: string) => ['review', 'branches', repo, search] as const,
  file: (repo: string, iid: number, path: string, oldPath: string | null) =>
    [...reviewKeys.mr(repo, iid), 'file', path, oldPath] as const,
  viewerFile: (source: ViewerSource, path: string, oldPath: string | null) =>
    source.kind === 'mr'
      ? reviewKeys.file(source.repo, source.iid, path, oldPath)
      : ([
          'review',
          'compare',
          source.repo,
          source.from,
          source.to,
          'file',
          path,
          oldPath,
        ] as const),
};

const enc = encodeURIComponent;

/** `scope`: a stacked branch's own changes (default) or the full MR diff. */
export function useMrReview(repo: string, iid: number, scope: ReviewScopeMode = 'own') {
  return useQuery({
    queryKey: reviewKeys.mrScope(repo, iid, scope),
    queryFn: ({ signal }) =>
      get<MrReview>(`/api/review/${enc(repo)}/mr/${iid}?scope=${scope}`, { signal }),
    enabled: Boolean(repo) && iid > 0,
    staleTime: 30_000,
  });
}

/** One file's whole text at the MR base and head (the "full file" view of a diff thread). Read when opened. */
export function useMrFile(
  repo: string,
  iid: number,
  path: string,
  oldPath: string | null,
  enabled: boolean,
) {
  return useQuery({
    queryKey: reviewKeys.file(repo, iid, path, oldPath),
    queryFn: ({ signal }) => {
      const q = new URLSearchParams({ path });
      if (oldPath && oldPath !== path) q.set('oldPath', oldPath);
      return get<MrFileTexts>(`/api/review/${enc(repo)}/mr/${iid}/file?${q.toString()}`, {
        signal,
      });
    },
    enabled: enabled && Boolean(repo && path) && iid > 0,
    staleTime: 60_000,
  });
}

/** The query part that says which refs a viewer source reads (`from`/`to` for a compare). */
function sourceBase(source: ViewerSource): { base: string; q: URLSearchParams } {
  if (source.kind === 'mr')
    return { base: `/api/review/${enc(source.repo)}/mr/${source.iid}`, q: new URLSearchParams() };
  return {
    base: `/api/review/${enc(source.repo)}/compare`,
    q: new URLSearchParams({ from: source.from, to: source.to }),
  };
}

/** One file's whole text on both sides of an MR or a compare, for the code viewer. */
export function useViewerFile(source: ViewerSource, path: string, oldPath: string | null) {
  return useQuery({
    queryKey: reviewKeys.viewerFile(source, path, oldPath),
    queryFn: ({ signal }) => {
      const { base, q } = sourceBase(source);
      q.set('path', path);
      if (oldPath && oldPath !== path) q.set('oldPath', oldPath);
      return get<MrFileTexts>(`${base}/file?${q.toString()}`, { signal });
    },
    enabled: Boolean(source.repo && path),
    staleTime: 60_000,
  });
}

/** Where a clicked class (`symbol`) or import string (`import`) in `file` is declared, at the head side. */
export function resolveSymbolAt(
  source: ViewerSource,
  file: string,
  what: { symbol: string } | { import: string },
  signal?: AbortSignal,
) {
  const { base, q } = sourceBase(source);
  q.set('file', file);
  if ('symbol' in what) q.set('symbol', what.symbol);
  else q.set('import', what.import);
  return get<ResolveSymbolResult>(`${base}/resolve?${q.toString()}`, signal ? { signal } : {});
}

export function useCompareReview(
  repo: string,
  from: string,
  to: string,
  scope: ReviewScopeMode = 'own',
) {
  return useQuery({
    queryKey: reviewKeys.compare(repo, from, to, scope),
    queryFn: ({ signal }) =>
      get<CompareReview>(
        `/api/review/${enc(repo)}/compare?${new URLSearchParams({ from, to, scope }).toString()}`,
        { signal },
      ),
    enabled: Boolean(repo && from && to && from !== to),
    staleTime: 60_000,
  });
}

export function useBranches(repo: string, search: string) {
  return useQuery({
    queryKey: reviewKeys.branches(repo, search),
    queryFn: ({ signal }) =>
      get<BranchList>(
        `/api/repos/${enc(repo)}/branches${search ? `?${new URLSearchParams({ search }).toString()}` : ''}`,
        { signal },
      ),
    enabled: Boolean(repo),
    staleTime: 60_000,
    // Keep the last list while a new search loads, but never another repository's branches.
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[2] === repo ? prev : undefined),
  });
}

interface Snapshot {
  /** Every cached scope of the review, as it was before the optimistic patch. */
  previous: [readonly unknown[], MrReview | undefined][];
}

const mrPath = (repo: string, iid: number) => `/api/mrs/${enc(repo)}/${iid}`;

function patch(
  d: MrReview | undefined,
  id: string,
  fn: (t: ReviewDiscussion) => ReviewDiscussion,
): MrReview | undefined {
  return d && { ...d, discussions: d.discussions.map((t) => (t.id === id ? fn(t) : t)) };
}

/** The three review writes share one shape: optimistic patch, rollback on error, refetch after. */
function useReviewMutation<V, R>(
  repo: string,
  iid: number,
  send: (v: V) => Promise<R>,
  optimistic: (d: MrReview | undefined, v: V) => MrReview | undefined,
) {
  const qc = useQueryClient();
  const key = reviewKeys.mr(repo, iid);
  return useMutation<R, Error, V, Snapshot>({
    mutationFn: send,
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueriesData<MrReview>({ queryKey: key });
      qc.setQueriesData<MrReview | undefined>({ queryKey: key }, (d) => optimistic(d, v));
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      for (const [k, d] of ctx?.previous ?? []) qc.setQueryData(k, d);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: key });
      void qc.invalidateQueries({ queryKey: mrKeys.detail(repo, iid), exact: true });
    },
  });
}

const pendingNote = (body: string) => ({
  id: -Date.now(),
  author: null,
  body: body.trim(),
  createdAt: Date.now(),
  unread: false,
});

export function useReviewComment(repo: string, iid: number) {
  return useReviewMutation<
    { position: ReviewPosition; body: string; headSha?: string },
    ReviewCommentResult
  >(
    repo,
    iid,
    (v) => post<ReviewCommentResult>(`${mrPath(repo, iid)}/comment`, v),
    (d, v) =>
      d && {
        ...d,
        discussions: [
          ...d.discussions,
          {
            id: `pending-${Date.now()}`,
            resolvable: true,
            resolved: false,
            notes: [pendingNote(v.body)],
            position: v.position,
          },
        ],
      },
  );
}

export function useReviewReply(repo: string, iid: number) {
  return useReviewMutation<{ discussionId: string; body: string }, MrReplyResult>(
    repo,
    iid,
    (v) => post<MrReplyResult>(`${mrPath(repo, iid)}/reply`, v),
    (d, v) => patch(d, v.discussionId, (t) => ({ ...t, notes: [...t.notes, pendingNote(v.body)] })),
  );
}

export function useReviewResolve(repo: string, iid: number) {
  return useReviewMutation<{ discussionId: string; resolved: boolean }, MrResolveResult>(
    repo,
    iid,
    (v) => post<MrResolveResult>(`${mrPath(repo, iid)}/resolve`, v),
    (d, v) => patch(d, v.discussionId, (t) => ({ ...t, resolved: v.resolved })),
  );
}

/** The approval state GitLab just confirmed, applied to a cached review. Pure. */
export function confirmedApproval(
  d: MrReview | undefined,
  r: MrApproveResult,
): MrReview | undefined {
  if (!d || r.dryRun) return d;
  return {
    ...d,
    approval: {
      ...d.approval,
      mode: r.mode,
      approvedByMe: r.approved,
      canApprove: !r.approved,
      canRevoke: r.approved && r.mode !== 'note_keyword',
      reason: null,
    },
  };
}

/**
 * Approve / revoke mine. NOT optimistic: the button says "Approved" only once GitLab (or dry-run) answered. The
 * answer itself updates the review (the server's MR cache catches up in the background, so an immediate refetch could
 * still show the old state); the MR's own `mrs.changed` event refreshes everything once the cache has it.
 */
export function useReviewApprove(repo: string, iid: number) {
  const qc = useQueryClient();
  return useMutation<MrApproveResult, Error, { approved: boolean }>({
    meta: {
      successToast: unlessDryRun<MrApproveResult>((r) =>
        i18n.t(r.approved ? 'toast.actions.approved' : 'toast.actions.unapproved'),
      ),
    },
    mutationFn: (v) => post<MrApproveResult>(`${mrPath(repo, iid)}/approve`, v),
    onSuccess: (r) => {
      qc.setQueriesData<MrReview | undefined>({ queryKey: reviewKeys.mr(repo, iid) }, (d) =>
        confirmedApproval(d, r),
      );
    },
    onError: () => {
      // A refusal may mean the cached state was stale: read it again.
      void qc.invalidateQueries({ queryKey: reviewKeys.mr(repo, iid) });
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: mrKeys.detail(repo, iid), exact: true });
      void qc.invalidateQueries({ queryKey: mrKeys.inboxRoot });
    },
  });
}

/** Where "Back" goes from a review session that was opened from the inbox, an MR drawer or the palette. */
export interface ReviewOrigin {
  from: string;
  label: string;
}

/**
 * A same-app path only: `/x`, never `//host` or `/\host` (both leave the origin in a browser), and no control
 * characters. Anything else is ignored, so a crafted `?back=` cannot send the reviewer off-site.
 */
export function safeBackPath(p: unknown): string | null {
  if (typeof p !== 'string' || p.length > 2000) return null;
  if (!p.startsWith('/') || p.startsWith('//') || p.startsWith('/\\')) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(p)) return null;
  return p;
}

/** The name of the place a path leads back to, for the Back button. */
export function backLabel(path: string): string {
  const p = path.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/';
  if (p === '/') return 'Workspace';
  if (/^\/mrs\/[^/]+\/\d+$/.test(p)) return 'MR detail';
  if (p === '/mrs') return 'MR Inbox';
  if (p === '/review') return 'Code Review';
  if (p === '/reviews') return 'Reviews';
  return 'Back';
}

/**
 * Where Back goes. History state first (it carries the label the link chose), then the URL's `?back=` (survives a
 * copied link, a new tab, a refresh in another browser).
 */
export function reviewOrigin(state: unknown, search = ''): ReviewOrigin | null {
  if (typeof state === 'object' && state !== null) {
    const s = state as { reviewFrom?: unknown; reviewFromLabel?: unknown };
    const from = safeBackPath(s.reviewFrom);
    if (from)
      return {
        from,
        label: typeof s.reviewFromLabel === 'string' ? s.reviewFromLabel : backLabel(from),
      };
  }
  const back = safeBackPath(new URLSearchParams(search).get('back'));
  return back ? { from: back, label: backLabel(back) } : null;
}

export const reviewPath = (repo: string, iid: number) => `/review/${enc(repo)}/mr/${iid}`;

/** Route state for a "Review in Code Reviewer" link, so the session can return where it started. */
export const reviewState = (from: string, label: string) => ({
  reviewFrom: from,
  reviewFromLabel: label,
});

/** Adds `?back=` to a review path (MR session or compare), keeping its own query. */
export function withBack(path: string, from: string): string {
  const back = safeBackPath(from);
  if (!back) return path;
  const [base, query = ''] = path.split('?');
  const qs = new URLSearchParams(query);
  qs.set('back', back);
  return `${base}?${qs.toString()}`;
}

/**
 * A link into a review that knows its way back: `to` carries `?back=` (the URL stays the source of truth)
 * and `state` the label. Spread into a `<Link>` or pass to `navigate(to, { state })`.
 */
export function reviewLink(repo: string, iid: number, from: string, label: string) {
  const back = safeBackPath(from);
  return {
    to: withBack(reviewPath(repo, iid), from),
    state: back ? reviewState(back, label) : undefined,
  };
}
