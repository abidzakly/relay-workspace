import type { CockpitSession } from '@relay/shared';
import type { CockpitHost } from './host';
import type { SessionSplits } from './sessionSplits';

/** Settings row (`state.<name>`) set once the old titles were renamed: the pass runs once per Relay. */
export const SPLIT_TITLES_STATE = 'cockpit.splitTitlesStripped';

/** The suffix a continued session used to get; its part number now says the same. */
const SPLIT_SUFFIX = / · (?:run|cont\.)$/;

export const stripSplitSuffix = (title: string): string => title.replace(SPLIT_SUFFIX, '');

/**
 * Once: every part of a split work keeps the name it started with. Strips ` · run` / ` · cont.` from the sessions
 * that took part in a split (their own title and the copies the split links keep). A rename that fails is left for
 * the UI, which hides the suffix too; the pass is not repeated.
 */
export async function stripSplitTitles(d: {
  sessions: readonly CockpitSession[];
  host: Pick<CockpitHost, 'sessionUpdate'>;
  splits: SessionSplits;
  done: () => boolean;
  markDone: () => void;
  warn: (msg: string, err: unknown) => void;
}): Promise<number> {
  if (d.done() || !d.host.sessionUpdate) return 0;
  let renamed = 0;
  for (const s of d.sessions) {
    if (!d.splits.get(s.id) || !SPLIT_SUFFIX.test(s.title)) continue;
    const title = stripSplitSuffix(s.title);
    try {
      await d.host.sessionUpdate(
        s.id,
        s.chat ? { title, chat: { titleSource: 'user' } } : { title, titleSource: 'user' },
      );
      renamed++;
    } catch (e) {
      d.warn('split title rename failed', e);
    }
  }
  d.splits.renameAll(stripSplitSuffix);
  d.markDone();
  return renamed;
}
