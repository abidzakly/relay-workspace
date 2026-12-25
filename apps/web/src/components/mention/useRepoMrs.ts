import { useMemo } from 'react';
import { useMrInbox } from '@/lib/mrApi';
import type { MentionMr } from './mrTone';

export interface RepoMrs {
  /** Every MR of the repo Relay knows (open, merged, closed). */
  all: MentionMr[] | undefined;
  byIid: ReadonlyMap<number, MentionMr>;
  loading: boolean;
}

const EMPTY = new Map<number, MentionMr>();

/** The MRs of one repo, any state, for `!` / `@mr:` mentions. `repo` empty = none. */
export function useRepoMrs(repo: string | null | undefined): RepoMrs {
  const inbox = useMrInbox({ repo: repo ?? '', state: 'all', reviewer: '' }, { enabled: !!repo });
  return useMemo(() => {
    if (!repo || !inbox.data)
      return { all: undefined, byIid: EMPTY, loading: !!repo && inbox.isLoading };
    const all = inbox.data.items
      .filter((m) => m.repoId === repo)
      .map((m): MentionMr => ({ iid: m.iid, title: m.title, state: m.state, draft: m.draft }));
    return { all, byIid: new Map(all.map((m) => [m.iid, m])), loading: false };
  }, [repo, inbox.data, inbox.isLoading]);
}
