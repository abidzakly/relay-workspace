import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { LocalDirListing, MrMentionFiles } from '@relay/shared';
import { get } from '@/lib/api';

/** Where `@` suggestions come from: one MR's files (changed + whole repo) and folders on the host computer. */

export const mentionKeys = {
  mrFiles: (repo: string, iid: number) => ['mention', 'mr-files', repo, iid] as const,
  dir: (dir: string) => ['mention', 'dir', dir] as const,
};

/** Loaded on the first `@` (`enabled`), then kept for a minute. A Reviews project (`~id`) has none. */
export function useMrMentionFiles(repo: string | null, iid: number | null, enabled: boolean) {
  return useQuery({
    queryKey: mentionKeys.mrFiles(repo ?? '', iid ?? 0),
    queryFn: () =>
      get<MrMentionFiles>(`/api/mrs/${encodeURIComponent(repo!)}/${iid}/mention-files`),
    enabled: enabled && !!repo && !!iid && !repo.startsWith('~'),
    staleTime: 60_000,
    retry: false,
  });
}

/** One folder for `@~/…` completion; the previous listing stays up while the next one loads. */
export function useLocalDir(dir: string | null) {
  return useQuery({
    queryKey: mentionKeys.dir(dir ?? ''),
    queryFn: () => get<LocalDirListing>(`/api/cockpit/fs/list?path=${encodeURIComponent(dir!)}`),
    enabled: !!dir,
    staleTime: 30_000,
    retry: false,
    placeholderData: keepPreviousData,
  });
}
