import { useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { InboxMr, MrInbox } from '@relay/shared';
import { mrKeys } from '@/lib/mrApi';

/**
 * What the inbox already knows about an MR (repo name, title), read from its cached lists, so the drawer's header is
 * filled the moment it opens instead of waiting for the live read.
 */
export function useInboxPeek(repo: string, iid: number): InboxMr | null {
  const qc = useQueryClient();
  return useMemo(() => {
    for (const [, data] of qc.getQueriesData<MrInbox>({ queryKey: mrKeys.inboxRoot })) {
      const hit = data?.items?.find((m) => m.repoId === repo && m.iid === iid);
      if (hit) return hit;
    }
    return null;
  }, [qc, repo, iid]);
}
