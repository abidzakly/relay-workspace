import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BaseSuggestResult,
  CardContentPreview,
  StackSuggestResult,
  MrOrderResult,
  CardStartAttachment,
  ExplainThreadChatResult,
  ExplainThreadResult,
  ThreadChatState,
  MrChatMessage,
  ChatFileRef,
  QueuedCardStart,
  SessionStackLink,
  AgentKind,
  CardStartStage,
  CardStartStatus,
  FigmaLink,
  NotionDocLink,
} from '@relay/shared';
import { useEffect, useState } from 'react';
import { getEventStream } from './sse';
import { del, get, post } from './api';
import { sessionKeys } from './sessionApi';
import { i18n } from '@/i18n';
import { onDone } from './actionToasts';

/** Cockpit: attention inbox, integrity gate, card start; agent sessions from reviewer threads. */
export interface AttentionItem {
  kind: 'agent_waiting' | 'turn_review' | 'ready_for_mr' | 'saved_note';
  title: string;
  detail: string;
  to: string;
  at: number;
}
export interface IntegrityStep {
  name: string;
  ok: boolean;
  tail: string;
  durationMs: number;
}
const e = encodeURIComponent;

export function useAttention() {
  return useQuery({
    queryKey: ['cockpit', 'sessions', 'attention'],
    queryFn: async () => (await get<{ items: AttentionItem[] }>('/api/cockpit/attention')).items,
    refetchInterval: 30_000,
  });
}

export function useIntegrity(ws: string) {
  return useMutation<{ ok: boolean; steps: IntegrityStep[] }, Error, void>({
    mutationFn: () => post(`/api/cockpit/ws/${e(ws)}/integrity`, {}),
  });
}

/** What Start with agent reads from the Notion card (whole body + parent), for the dialog preview. */
export function useCardContent(cardId: string | null) {
  return useQuery({
    queryKey: ['cockpit', 'card-content', cardId ?? ''],
    queryFn: ({ signal }) =>
      get<CardContentPreview>(`/api/cockpit/card-content/${e(cardId!)}`, { signal }),
    enabled: !!cardId,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function useBases(ws: string | null) {
  return useQuery({
    queryKey: ['cockpit', 'workspaces', ws ?? '', 'bases'],
    queryFn: async () =>
      (await get<{ items: { name: string; label: string }[] }>(`/api/cockpit/ws/${e(ws!)}/bases`))
        .items,
    enabled: !!ws,
  });
}

/** Bulk start's "Analyze order with AI": which cards build on which. Read-only. */
export function useStackSuggest() {
  return useMutation<StackSuggestResult, Error, { cardIds: string[] }>({
    mutationFn: (b) => post('/api/cockpit/stack-suggest', b),
  });
}

/** MR inbox "Merge order": the AI's suggested order to merge one repo's open MRs. Read-only. */
export function useMrOrder() {
  return useMutation<MrOrderResult, Error, { repoId: string; fresh?: boolean }>({
    mutationFn: (b) => post('/api/cockpit/mr-order', b),
  });
}

export function useBaseSuggest() {
  return useMutation<BaseSuggestResult, Error, { cardId: string; workspaceId: string }>({
    mutationFn: (b) => post('/api/cockpit/base-suggest', b),
  });
}

/** The thread, plus the agent picked in the "Ask AI" panel (unset = Settings > AI). */
interface ThreadExplainInput {
  repoId: string;
  iid: number;
  discussionId: string;
  agent?: AgentKind;
  model?: string;
}

type ThreadIds = Pick<ThreadExplainInput, 'repoId' | 'iid' | 'discussionId'>;

const threadChatKey = (k: ThreadIds) => ['threadChat', k.repoId, k.iid, k.discussionId] as const;

/** The thread's saved "Ask AI" conversation (null = none yet), so reopening shows the same answers. */
export function useThreadChatState(k: ThreadIds) {
  return useQuery({
    queryKey: threadChatKey(k),
    queryFn: ({ signal }) =>
      get<{ saved: ThreadChatState | null }>(
        `/api/cockpit/thread-chat?${new URLSearchParams({
          repoId: k.repoId,
          iid: String(k.iid),
          discussionId: k.discussionId,
        }).toString()}`,
        { signal },
      ).then((r) => r.saved),
    staleTime: 60_000,
  });
}

/**
 * The saved "Ask AI" verdict of each of these threads (null = not checked yet), read like `useThreadChatState` and
 * kept in the same cache, so a check made in a thread's panel shows here at once.
 */
export function useThreadVerdicts(repoId: string, iid: number, discussionIds: readonly string[]) {
  return useQueries({
    queries: discussionIds.map((discussionId) => {
      const k = { repoId, iid, discussionId };
      return {
        queryKey: threadChatKey(k),
        queryFn: ({ signal }: { signal: AbortSignal }) =>
          get<{ saved: ThreadChatState | null }>(
            `/api/cockpit/thread-chat?${new URLSearchParams({
              repoId,
              iid: String(iid),
              discussionId,
            }).toString()}`,
            { signal },
          ).then((r) => r.saved),
        staleTime: 60_000,
      };
    }),
    combine: (results) => ({
      loading: results.some((r) => r.isLoading),
      verdicts: new Map(
        discussionIds.map((id, i) => [id, results[i]?.data?.explanation ?? null] as const),
      ),
    }),
  });
}

/** "Ask AI" on a reviewer's thread: checks the comment against the MR's commits and changes. Saved on the server. */
export function useThreadExplain() {
  const qc = useQueryClient();
  return useMutation<
    ExplainThreadResult & { saved: ThreadChatState },
    Error,
    ThreadExplainInput & { context?: string }
  >({
    mutationFn: (b) => post('/api/cockpit/thread-explain', b),
    onSuccess: (r, b) => qc.setQueryData(threadChatKey(b), r.saved),
  });
}

/**
 * A follow-up in a thread's "Ask AI" chat. The history goes along for the prompt; the server saves the first `keep`
 * turns plus this question and answer (fewer than saved = regenerate from there).
 */
export function useThreadChat() {
  const qc = useQueryClient();
  return useMutation<
    ExplainThreadChatResult & { saved: ThreadChatState },
    Error,
    ThreadExplainInput & {
      question: string;
      history: MrChatMessage[];
      keep: number;
      mentions?: string[];
      /** Files sent with the question (`POST /api/chat-files`). */
      files?: ChatFileRef[];
      /** Images go by name only (the picked agent cannot see them). */
      skipImages?: boolean;
    }
  >({
    mutationFn: (b) => post('/api/cockpit/thread-explain', b),
    onSuccess: (r, b) => qc.setQueryData(threadChatKey(b), r.saved),
  });
}

export type ThreadAgentMode = 'review' | 'fix';

/** Starts an agent session on a reviewer's thread; the caller then navigates to it. */
export function useThreadAgent() {
  const qc = useQueryClient();
  return useMutation<
    {
      workspaceId: string;
      sessionId: string;
      branch: string;
      attachments: number;
      failedAttachments: number;
      reused: boolean;
    },
    Error,
    {
      repoId: string;
      iid: number;
      discussionId: string;
      mode: ThreadAgentMode;
      agent?: AgentKind;
      model?: string;
      /** The thread's "Ask AI" chat so far, handed to the agent as context. */
      conversation?: MrChatMessage[];
      /** Files `@`-mentioned in that chat: listed for the agent to open. */
      mentions?: string[];
      /** Start a fresh session even when one already works on this MR. */
      newSession?: boolean;
    }
  >({
    mutationFn: (b) => post('/api/cockpit/thread-agent', b),
    onSettled: () => void qc.invalidateQueries({ queryKey: sessionKeys.list }),
  });
}

/** "Fix all threads": the selected unresolved threads in one agent session; the caller then navigates to it. */
export function useThreadsAgent() {
  const qc = useQueryClient();
  return useMutation<
    {
      workspaceId: string;
      sessionId: string;
      branch: string;
      threads: number;
      attachments: number;
      failedAttachments: number;
      reused: boolean;
    },
    Error,
    {
      repoId: string;
      iid: number;
      discussionIds: string[];
      /** Grill me on the open decisions before the agent plans. */
      grill: boolean;
      agent?: AgentKind;
      model?: string;
      /** Start a fresh session even when one already works on this MR. */
      newSession?: boolean;
      /** My notes for the agent (markdown; its GitLab image uploads are downloaded for it). */
      notes?: string;
    }
  >({
    mutationFn: (b) => post('/api/cockpit/threads-agent', b),
    onSettled: () => void qc.invalidateQueries({ queryKey: sessionKeys.list }),
  });
}

export interface ReviseResult {
  workspaceId: string;
  sessionId: string;
  branch: string;
  attachments: number;
  failedAttachments: number;
}

/** The brief from the Make more changes / Propose changes dialog. */
export interface ReviseBrief {
  agent?: AgentKind;
  model?: string;
  extraPrompt?: string;
  figmaUrl?: string;
  /** Figma node links with their `@figma:` labels. */
  figmaLinks?: FigmaLink[];
  attachments?: CardStartAttachment[];
  figmaWrite?: boolean;
}

/** "Make more changes" on a draft MR: a new agent session on its branch with the user's brief; the caller navigates. */
export function useMrRevise() {
  const qc = useQueryClient();
  return useMutation<ReviseResult, Error, ReviseBrief & { repoId: string; iid: number }>({
    mutationFn: (b) => post('/api/cockpit/mr-revise', b),
    onSettled: () => void qc.invalidateQueries({ queryKey: sessionKeys.list }),
  });
}

/** "Propose changes" on Create MR: the same, on a branch that has no MR yet (no branch picker). */
export function useBranchRevise() {
  const qc = useQueryClient();
  return useMutation<ReviseResult, Error, ReviseBrief & { repoId: string; branch: string }>({
    mutationFn: (b) => post('/api/cockpit/branch-revise', b),
    onSettled: () => void qc.invalidateQueries({ queryKey: sessionKeys.list }),
  });
}

export function useCardStart() {
  const qc = useQueryClient();
  return useMutation<
    {
      branch: string;
      sessionId: string | null;
      workspaceId: string;
      worktree: boolean;
      status: CardStartStatus | null;
    },
    Error,
    {
      cardId: string;
      workspaceId: string;
      base: string;
      agent: AgentKind | null;
      replace?: boolean;
      /** The card's branch already exists: `replace` resets it to the base, `reuse` checks it out as it is. */
      existing?: 'replace' | 'reuse';
      /** Bulk start: a busy workspace gives the card its own git worktree. */
      worktree?: 'auto';
      /** Replaces the card's branch name when that one is not a valid git branch name. */
      branchName?: string;
      /** Its steps come back as `card.start.progress` events: see `useStartProgress`. */
      progressId?: string;
      /** The card's running agent session to stop for this start. */
      replaceSession?: string;
      extraPrompt?: string;
      figmaUrl?: string;
      figmaLinks?: FigmaLink[];
      notionDocs?: NotionDocLink[];
      attachments?: CardStartAttachment[];
      figmaWrite?: boolean;
      grill?: boolean;
    }
  >({
    meta: {
      successToast: onDone<{ branch: string }>((r) =>
        i18n.t('toast.actions.cardStarted', { branch: r.branch }),
      ),
    },
    mutationFn: (b) => post('/api/cockpit/card-start', b),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: sessionKeys.list });
      // A worktree start adds a workspace.
      void qc.invalidateQueries({ queryKey: ['cockpit', 'workspaces'] });
    },
  });
}

const queueKey = ['cockpit', 'queue'] as const;

/** Stacked card starts waiting for their parent card's branch. Refreshed by `cockpit.changed {what: 'queue'}`. */
const fetchQueue = () =>
  get<{ items: QueuedCardStart[]; links?: SessionStackLink[] }>('/api/cockpit/card-start/queue');

export function useStartQueue() {
  return useQuery({ queryKey: queueKey, queryFn: fetchQueue, select: (d) => d.items });
}

/** Sessions waiting for a card started before them ("Before a session"). Same request as the queue. */
export function useStackLinks() {
  return useQuery({ queryKey: queueKey, queryFn: fetchQueue, select: (d) => d.links ?? [] });
}

/** Starts a card before a session that still plans: that session waits, then is rebased onto the new branch. */
export function useInsertBefore() {
  const qc = useQueryClient();
  return useMutation<
    {
      link: SessionStackLink;
      sessionId: string | null;
      workspaceId: string;
      status: CardStartStatus | null;
    },
    Error,
    Parameters<ReturnType<typeof useCardStart>['mutate']>[0] & { beforeSessionId: string }
  >({
    mutationFn: (b) => post('/api/cockpit/card-start/insert-before', b),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queueKey });
      void qc.invalidateQueries({ queryKey: sessionKeys.list });
      void qc.invalidateQueries({ queryKey: ['cockpit', 'workspaces'] });
    },
  });
}

export function useRetryStackLink() {
  const qc = useQueryClient();
  return useMutation<SessionStackLink, Error, string>({
    meta: { successToast: 'toast.actions.stackRetried' },
    mutationFn: (id) => post(`/api/cockpit/card-start/stacks/${e(id)}/retry`, {}),
    onSettled: () => void qc.invalidateQueries({ queryKey: queueKey }),
  });
}

export function useRemoveStackLink() {
  const qc = useQueryClient();
  return useMutation<unknown, Error, string>({
    mutationFn: (id) => del(`/api/cockpit/card-start/stacks/${e(id)}`),
    onSettled: () => void qc.invalidateQueries({ queryKey: queueKey }),
  });
}

export function useEnqueueCardStart() {
  const qc = useQueryClient();
  return useMutation<
    QueuedCardStart,
    Error,
    {
      cardId: string;
      parentCardId: string;
      workspaceId: string;
      agent: AgentKind;
      branchName?: string;
      extraPrompt?: string;
      figmaUrl?: string;
      figmaLinks?: FigmaLink[];
      notionDocs?: NotionDocLink[];
      attachments?: CardStartAttachment[];
      figmaWrite?: boolean;
      grill?: boolean;
    }
  >({
    meta: {
      successToast: onDone<QueuedCardStart>((r) =>
        i18n.t('toast.actions.cardQueued', { parent: r.parentTitle }),
      ),
    },
    mutationFn: (b) => post('/api/cockpit/card-start/queue', b),
    onSettled: () => void qc.invalidateQueries({ queryKey: queueKey }),
  });
}

export function useQueuedStartNow() {
  const qc = useQueryClient();
  return useMutation<QueuedCardStart, Error, { id: string; existing?: 'replace' | 'reuse' }>({
    mutationFn: ({ id, existing }) =>
      post(`/api/cockpit/card-start/queue/${e(id)}/start`, existing ? { existing } : {}),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queueKey });
      void qc.invalidateQueries({ queryKey: sessionKeys.list });
      void qc.invalidateQueries({ queryKey: ['cockpit', 'workspaces'] });
    },
  });
}

export function useCancelQueuedStart() {
  const qc = useQueryClient();
  return useMutation<unknown, Error, string>({
    mutationFn: (id) => del(`/api/cockpit/card-start/queue/${e(id)}`),
    onSettled: () => void qc.invalidateQueries({ queryKey: queueKey }),
  });
}

export interface StartStep {
  stage: CardStartStage;
  detail: string | null;
}

/** The steps a card start reported so far, live, for the start sent with `progressId: startId` (null = none). */
export function useStartProgress(startId: string | null): StartStep[] {
  const [steps, setSteps] = useState<StartStep[]>([]);
  useEffect(() => {
    setSteps([]);
    if (!startId) return;
    return getEventStream().subscribe((e) => {
      if (e.type !== 'card.start.progress' || e.startId !== startId) return;
      setSteps((prev) =>
        prev.some((s) => s.stage === e.stage)
          ? prev
          : [...prev, { stage: e.stage, detail: e.detail ?? null }],
      );
    });
  }, [startId]);
  return steps;
}
