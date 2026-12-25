import { useEffect, useMemo, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { create } from 'zustand';
import {
  formatAskRound,
  parseRelayActions,
  type KeyPoint,
  type KeyPointTurn,
  type KeyPointsView,
  type PlanPoint,
} from '@relay/shared';
import { get, post, put } from '@/lib/api';
import type { DocAsk, DocItem } from '@/lib/conversation';
import { planTitle, plansOf } from './plans';

/** How long a finished turn rests before it is read into the index (a quick follow-up joins it). */
const UPDATE_PAUSE_MS = 2_500;
/** The most turns sent in one update (the server keeps the latest ones within its budget). */
const MAX_TURNS = 60;
const USER_MAX = 8_000;
const REPLY_MAX = 16_000;

export const keyPointsKey = (sessionId: string) => ['cockpit', 'keypoints', sessionId] as const;

function cut(text: string, max: number): string {
  return text.length <= max
    ? text
    : `${text.slice(0, max * 0.6)}\n…\n${text.slice(-max * 0.4 + 2)}`;
}

/** An ask as a line of the turn: the questions with the answers picked, or a plan with how it was answered. */
function askText(ask: DocAsk): string | null {
  if (ask.ask === 'question' && ask.answers) {
    return `Questions answered by the developer:\n${formatAskRound({ questions: ask.questions, answers: ask.answers })}`;
  }
  if (ask.ask === 'plan' && ask.plan) {
    return `Plan proposed: ${planTitle(ask.plan)} (${ask.outcome ?? 'waiting for an answer'})`;
  }
  return null;
}

/**
 * The chat as turns: each developer message with the agent's words up to the next one, plus the questions it answered
 * and the plans proposed (tool runs, permissions and notices left out, the suggested-actions block cut off). Turn n is
 * the n-th message, the same numbers the chat shows.
 */
export function turnsOf(items: readonly DocItem[]): KeyPointTurn[] {
  const out: { n: number; user: string; reply: string[] }[] = [];
  for (const it of items) {
    if (it.kind === 'user') out.push({ n: out.length + 1, user: it.text, reply: [] });
    else if (it.kind === 'text' && out.length) {
      const text = parseRelayActions(it.text).rest.trim();
      if (text) out.at(-1)!.reply.push(text);
    } else if (it.kind === 'ask' && out.length) {
      const text = askText(it.ask);
      if (text) out.at(-1)!.reply.push(text);
    }
  }
  return out.map((t) => ({
    n: t.n,
    user: cut(t.user.trim(), USER_MAX),
    reply: cut(t.reply.join('\n\n'), REPLY_MAX),
  }));
}

export function useKeyPointsView(sessionId: string | null) {
  return useQuery({
    queryKey: keyPointsKey(sessionId ?? ''),
    queryFn: ({ signal }) =>
      get<KeyPointsView>(`/api/cockpit/sessions/${sessionId}/keypoints`, { signal }),
    enabled: !!sessionId,
    staleTime: 30_000,
  });
}

/** Turns key points on or off for one chat (null: follow Settings → AI). */
export function useToggleKeyPoints(sessionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean | null) =>
      put<KeyPointsView>(`/api/cockpit/sessions/${sessionId}/keypoints/enabled`, { enabled }),
    onSuccess: (view) => qc.setQueryData(keyPointsKey(sessionId), view),
  });
}

/** One point's thread summed up (kept on the server until the point grows). */
export function useKeyPointSummary(sessionId: string, turns: readonly KeyPointTurn[]) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (point: KeyPoint) =>
      post<{ summary: string; view: KeyPointsView }>(
        `/api/cockpit/sessions/${sessionId}/keypoints/${point.id}/summary`,
        {
          turns: turns
            .filter((t) => t.n >= point.turnFrom && t.n <= point.turnTo)
            .slice(-MAX_TURNS),
        },
      ),
    onSuccess: (r) => qc.setQueryData(keyPointsKey(sessionId), r.view),
  });
}

/** Saves the chat's plans when they differ from the kept ones (on open, which backfills, and after each plan). */
function usePlanSync(
  sessionId: string,
  items: readonly DocItem[],
  ready: boolean,
  kept: readonly PlanPoint[] | undefined,
) {
  const qc = useQueryClient();
  const plans = useMemo(() => plansOf(items), [items]);
  const json = JSON.stringify(plans);
  const keptJson = kept ? JSON.stringify(kept) : null;
  // A failed save is not retried for the same list.
  const failed = useRef<string | null>(null);
  const save = useMutation({
    mutationFn: (body: { plans: PlanPoint[] }) =>
      put<KeyPointsView>(`/api/cockpit/sessions/${sessionId}/keypoints/plans`, body),
    onSuccess: (next) => qc.setQueryData(keyPointsKey(sessionId), next),
    onError: (_e, body) => {
      failed.current = JSON.stringify(body.plans);
    },
  });
  const { mutate, isPending } = save;
  const plansRef = useRef(plans);
  plansRef.current = plans;

  useEffect(() => {
    if (!ready || keptJson === null || isPending || json === keptJson || failed.current === json) {
      return;
    }
    const timer = setTimeout(() => mutate({ plans: plansRef.current }), 800);
    return () => clearTimeout(timer);
  }, [ready, json, keptJson, isPending, mutate]);
}

/**
 * The chat's key points, kept up to date: once a turn has finished and rested, the turns the index has not read yet
 * go to the server, which asks the `chat-keypoints` template. Nothing is sent while the chat is off, shorter than
 * the turns set in Settings → AI, still loading, or working. The chat's plans are saved whatever the setting.
 */
export function useKeyPoints({
  sessionId,
  items,
  ready,
  working,
}: {
  sessionId: string;
  items: readonly DocItem[];
  ready: boolean;
  working: boolean;
}) {
  const qc = useQueryClient();
  const view = useKeyPointsView(sessionId);
  const turns = useMemo(() => turnsOf(items), [items]);
  const total = turns.length;
  const data = view.data;
  const due = ready && !working && !!data?.enabled && total >= data.minTurns && total > data.upTo;
  // A failed update is not retried for the same turn count (the next turn tries again).
  const failedAt = useRef(0);
  const update = useMutation({
    mutationFn: (body: { turns: KeyPointTurn[]; total: number }) =>
      post<KeyPointsView>(`/api/cockpit/sessions/${sessionId}/keypoints`, body),
    onSuccess: (next) => qc.setQueryData(keyPointsKey(sessionId), next),
    onError: (_e, body) => {
      failedAt.current = body.total;
    },
  });
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const { mutate, isPending } = update;
  const upTo = data?.upTo ?? 0;
  usePlanSync(sessionId, items, ready, data?.plans);

  useEffect(() => {
    if (!due || isPending || failedAt.current === total) return;
    const timer = setTimeout(() => {
      const fresh = turnsRef.current.filter((t) => t.n > upTo).slice(-MAX_TURNS);
      if (fresh.length) mutate({ turns: fresh, total });
    }, UPDATE_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [due, isPending, total, upTo, mutate]);

  return { view: data ?? null, loading: view.isLoading, turns, total, updating: isPending };
}

/** A key point picked somewhere else (the sidebar's hold): the chat jumps to its turn once it has opened. */
export const usePendingJump = create<{
  jump: { sessionId: string; turn: number; to: number } | null;
  set: (jump: { sessionId: string; turn: number; to: number } | null) => void;
}>((set) => ({ jump: null, set: (jump) => set({ jump }) }));
