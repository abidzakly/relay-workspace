import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  SESSION_SEARCH_MIN,
  type ChatBreakdown,
  type ChatSlimResult,
  type ChatStorageReport,
  type SessionSearchResult,
} from '@relay/shared';
import { get, post } from './api';
import { sessionKeys } from './sessionApi';

/** Chat sizes (Settings → Storage → Chats, and the Cockpit size badge). The host keeps them current. */
export const chatStorageKeys = {
  report: ['cockpit', 'chat-storage'] as const,
  breakdown: (id: string) => ['cockpit', 'chat-storage', id, 'breakdown'] as const,
  search: (q: string) => ['cockpit', 'chat-storage', 'search', q] as const,
};

const SEARCH_DEBOUNCE_MS = 400;

/**
 * "Search messages": what you and the agents wrote, searched on the host. Runs about 400 ms after the text stops
 * changing, from 3 characters; the last result stays on screen while the next one loads.
 */
export function useSessionSearch(text: string, enabled: boolean) {
  const q = text.trim();
  const [settled, setSettled] = useState(q);
  useEffect(() => {
    const id = setTimeout(() => setSettled(q), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [q]);
  const on = enabled && settled.length >= SESSION_SEARCH_MIN;
  const query = useQuery({
    queryKey: chatStorageKeys.search(settled),
    queryFn: () =>
      get<SessionSearchResult>(`/api/cockpit/chat-storage/search?q=${encodeURIComponent(settled)}`),
    enabled: on,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
    retry: false,
  });
  return {
    /** Ids of the sessions whose messages match. */
    hits: on && query.data ? new Set(query.data.items.map((x) => x.id)) : undefined,
    snippets:
      on && query.data ? new Map(query.data.items.map((x) => [x.id, x.snippet])) : undefined,
    partial: on && Boolean(query.data?.partial),
    /** Typing, or the search is on its way. */
    loading: enabled && q.length >= SESSION_SEARCH_MIN && (q !== settled || query.isFetching),
    error: on ? query.error : null,
  };
}

const e = encodeURIComponent;

export function useChatStorage(opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: chatStorageKeys.report,
    queryFn: () => get<ChatStorageReport>('/api/cockpit/chat-storage'),
    enabled: opts.enabled ?? true,
    staleTime: 30_000,
    refetchInterval: 60_000,
    // An older host agent has no chat storage: no badge, no retries.
    retry: false,
  });
}

/** The size label of a byte count, shared by Settings and the Cockpit badge. */
export const sizeLabel = (b: number) =>
  b >= 1024 ** 3
    ? `${(b / 1024 ** 3).toFixed(1)} GB`
    : b >= 1024 ** 2
      ? `${(b / 1024 ** 2).toFixed(1)} MB`
      : `${Math.max(1, Math.round(b / 1024))} KB`;

/** Reads the chat's files on demand: can take a second on a big transcript. */
export function useChatBreakdown(id: string | null) {
  return useQuery({
    queryKey: chatStorageKeys.breakdown(id ?? ''),
    queryFn: () => get<ChatBreakdown>(`/api/cockpit/chat-storage/${e(id!)}/breakdown`),
    enabled: id !== null,
    staleTime: 60_000,
  });
}

function useRefresh() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: chatStorageKeys.report }),
      qc.invalidateQueries({ queryKey: sessionKeys.list }),
    ]);
}

export function useSlimChat() {
  const refresh = useRefresh();
  return useMutation<ChatSlimResult, Error, string>({
    mutationFn: (id) => post(`/api/cockpit/chat-storage/${e(id)}/slim`, {}),
    onSettled: () => void refresh(),
  });
}

export function useDeleteStoredChat() {
  const refresh = useRefresh();
  return useMutation<{ id: string; bytes: number }, Error, string>({
    mutationFn: (id) => post(`/api/cockpit/chat-storage/${e(id)}/delete`, {}),
    onSettled: () => void refresh(),
  });
}
