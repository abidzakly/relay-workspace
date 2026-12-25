import type { MrState } from '@relay/shared';
import {
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  type LucideIcon,
} from 'lucide-react';

/** An MR a box can mention: what its chip, row and highlight need. */
export interface MentionMr {
  iid: number;
  title: string;
  state: MrState;
  draft: boolean;
}

export type MrToneKey = 'open' | 'draft' | 'merged' | 'closed';

export interface MrTone {
  key: MrToneKey;
  Icon: LucideIcon;
  /** The square tile of a suggestion row. */
  tile: string;
  /** A sent-message chip. */
  chip: string;
  /** The highlight behind the text in a field. */
  mark: string;
}

/**
 * How an MR mention looks for its state: open (green), draft (dashed, muted), merged (violet), closed (red, muted).
 * Colour never stands alone: each has its own icon, and rows and chips also print the state word.
 */
export function mrTone(m: Pick<MentionMr, 'state' | 'draft'>): MrTone {
  if (m.state === 'merged')
    return {
      key: 'merged',
      Icon: GitMerge,
      tile: 'border-emphasis/30 bg-emphasis/10 text-emphasis',
      chip: 'border-emphasis/30 bg-emphasis/10 text-emphasis',
      mark: 'bg-emphasis/15 shadow-[0_0_0_2px_color-mix(in_oklab,var(--emphasis)_15%,transparent)]',
    };
  if (m.state === 'closed')
    return {
      key: 'closed',
      Icon: GitPullRequestClosed,
      tile: 'border-destructive/30 bg-destructive/10 text-destructive',
      chip: 'border-destructive/30 bg-destructive/10 text-destructive',
      mark: 'bg-destructive/12 shadow-[0_0_0_2px_color-mix(in_oklab,var(--destructive)_12%,transparent)]',
    };
  if (m.draft)
    return {
      key: 'draft',
      Icon: GitPullRequestDraft,
      tile: 'border-dashed border-muted-foreground/50 bg-muted text-muted-foreground',
      chip: 'border-dashed border-muted-foreground/50 bg-muted text-muted-foreground',
      mark: 'bg-muted shadow-[0_0_0_2px_var(--muted)]',
    };
  return {
    key: 'open',
    Icon: GitPullRequest,
    tile: 'border-success/30 bg-success/10 text-success',
    chip: 'border-success/30 bg-success/10 text-success',
    mark: 'bg-success/15 shadow-[0_0_0_2px_color-mix(in_oklab,var(--success)_15%,transparent)]',
  };
}

export const isOpenMr = (m: Pick<MentionMr, 'state'>): boolean =>
  m.state === 'opened' || m.state === 'locked';

/** Open MRs first, then merged and closed; newest first within each. */
export function sortMentionMrs(list: readonly MentionMr[]): MentionMr[] {
  return [...list].sort((a, b) => Number(isOpenMr(b)) - Number(isOpenMr(a)) || b.iid - a.iid);
}
