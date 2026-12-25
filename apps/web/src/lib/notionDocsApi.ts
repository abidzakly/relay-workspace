import { useQueries, useQuery } from '@tanstack/react-query';
import type { NotionDocHit, NotionDocTitle } from '@relay/shared';
import { get } from './api';

const e = encodeURIComponent;

/** Pages the Notion connection of Settings can see whose title matches `q` (empty: the latest edited). */
export function useNotionSearch(q: string, enabled: boolean) {
  return useQuery({
    queryKey: ['notion', 'docs', 'search', q.trim()],
    queryFn: ({ signal }) =>
      get<{ items: NotionDocHit[] }>(`/api/notion/docs/search?q=${e(q.trim())}`, { signal }),
    enabled,
    staleTime: 60_000,
    retry: false,
    placeholderData: (prev) => prev,
  });
}

/** Each page's title, or why it cannot be used (not shared with Relay, a database). One query per page. */
export function useNotionTitles(pageIds: readonly (string | null)[]) {
  return useQueries({
    queries: pageIds.map((id) => ({
      queryKey: ['notion', 'docs', 'title', id ?? ''],
      queryFn: () => get<NotionDocTitle>(`/api/notion/docs/${e(id!)}/title`),
      enabled: !!id,
      staleTime: 5 * 60_000,
      retry: false,
    })),
  });
}
