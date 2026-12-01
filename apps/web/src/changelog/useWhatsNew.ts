import { useEffect, useMemo } from 'react';
import { useUiStore } from '@/store/ui';
import { LATEST_VERSION, compareVersions, releases } from './releases';

/** Versions this browser has not seen the notes of yet, newest first. */
export function unseenVersions(lastSeen: string | null): string[] {
  if (!LATEST_VERSION || lastSeen === null) return [];
  // A browser from before the changelog: only the release that brought it counts as new.
  if (lastSeen === '') return [LATEST_VERSION];
  return releases('en')
    .map((r) => r.version)
    .filter((v) => compareVersions(v, lastSeen) > 0);
}

/** What is new for this browser, and a way to mark it read. */
export function useWhatsNew() {
  const lastSeen = useUiStore((s) => s.lastSeenVersion);
  const setLastSeen = useUiStore((s) => s.setLastSeenVersion);
  const unseen = useMemo(() => unseenVersions(lastSeen), [lastSeen]);
  return {
    unseen,
    latest: LATEST_VERSION,
    markSeen: () => {
      if (LATEST_VERSION) setLastSeen(LATEST_VERSION);
    },
  };
}

/** Mounted once in the layout: a fresh install records the current release silently, so it starts with nothing new. */
export function useWhatsNewInit() {
  const lastSeen = useUiStore((s) => s.lastSeenVersion);
  const setLastSeen = useUiStore((s) => s.setLastSeenVersion);
  useEffect(() => {
    if (lastSeen === null && LATEST_VERSION) setLastSeen(LATEST_VERSION);
  }, [lastSeen, setLastSeen]);
}
