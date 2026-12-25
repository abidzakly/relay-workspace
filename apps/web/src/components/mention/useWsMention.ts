import type { MentionChangedFile, WsBranch } from '@relay/shared';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useWsBranches, useWsTree } from '@/lib/cockpitApi';
import type { MentionBranch } from './types';
import type { FileMentionOptions } from './useFileMention';
import { useSessionMention } from './useSessionMention';

export type WsMention = Omit<FileMentionOptions, 'ref' | 'value' | 'setValue'>;

/**
 * Where `@` suggestions come from in an instruction box: the workspace's files (loaded the first time a list opens),
 * optional changed files listed first, files on this computer (`@~/…`) and the repo's other branches (`@branch:…`).
 */
export function useWsMention(
  wsId: string | null | undefined,
  opts: {
    changed?: readonly MentionChangedFile[];
    disabled?: boolean;
    /** The session this box writes to: not offered as `@session:`. */
    sessionId?: string | null;
  } = {},
): WsMention {
  const { t } = useTranslation();
  const [on, setOn] = useState(false);
  const tree = useWsTree(on && wsId ? wsId : null);
  const branchList = useWsBranches(on && wsId ? wsId : null);
  const branches = useMemo(() => toMentionBranches(branchList.data?.branches), [branchList.data]);
  const sessions = useSessionMention(on, opts.sessionId);
  return {
    ...sessions,
    repo: tree.data?.paths,
    repoLabel: t('mention.sections.repoWorkspace'),
    repoTruncated: tree.data?.truncated,
    changed: opts.changed,
    changeStats: false,
    local: true,
    branches,
    branchesLoading: branchList.isLoading && on && !!wsId,
    loading: tree.isLoading && on && !!wsId,
    onActivate: () => setOn(true),
    disabled: opts.disabled,
  };
}

/** Branches `@branch:` offers: every one except the branch checked out here. */
export function toMentionBranches(
  list: readonly WsBranch[] | undefined,
): MentionBranch[] | undefined {
  return list
    ?.filter((b) => !b.current)
    .map((b) => ({ name: b.name, remoteOnly: b.remote && !b.local }));
}
