import { Layers, Smartphone } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { WsStatusView } from '@relay/shared';
import { Link } from 'react-router';
import { useWsStatus } from '@/lib/cockpitApi';
import { deckPath } from '@/lib/deckApi';
import { benchPath, rememberBenchReturn } from '@/lib/benchReturn';
import { canRunRepo } from '@/lib/runBranchApi';
import type { SessionView } from '@/lib/sessionApi';

/** Which of Review and Test it show: the suggested-actions box drops the AI's repeats of them. */
export function nextStepsOf(
  s: SessionView,
  wsId: string | null,
  repoId: string | null,
  st: WsStatusView | undefined,
): { review: boolean; bench: string | null; branch: string | null } {
  if (!s.waiting || !wsId) return { review: false, bench: null, branch: null };
  const turn = s.turn;
  const review = !!turn && !turn.reviewed && (turn.files ?? 0) > 0;
  const branch = st?.branch ?? null;
  // Something to test: this turn changed files, or the branch has commits not pushed yet.
  const changed = (turn?.files ?? 0) > 0 || (st?.ahead ?? 0) > 0;
  // The bench page links back here: the same path the bench builds for itself.
  const bench =
    repoId && branch && canRunRepo(repoId) && changed ? benchPath(repoId, branch) : null;
  return { review, bench, branch };
}

/**
 * What to do once the agent finished a turn: review what it changed (a deck over the turn's diff), and run the
 * branch on the Test Bench. Push sits in the run bar below.
 */
export function NextSteps({
  s,
  wsId,
  repoId,
}: {
  s: SessionView;
  /** Unset for a chat: it has no workspace, so nothing to review or run. */
  wsId: string | null;
  /** The workspace's repo (a worktree's comes from its parent). */
  repoId: string | null;
}) {
  const { t } = useTranslation();
  const status = useWsStatus(s.waiting ? wsId : null);
  const turn = s.turn;
  const { review, bench, branch } = nextStepsOf(s, wsId, repoId, status.data);
  if (!review && !bench) return null;

  return (
    <div className="flex flex-wrap gap-2">
      {review && turn && (
        <Link
          to={deckPath({
            kind: 'local',
            workspaceId: s.workspaceId,
            mode: 'turn',
            ...(turn.checkpoint ? { base: String(turn.checkpoint) } : {}),
          })}
          state={{ from: `/cockpit?session=${s.id}` }}
          className="flex min-w-0 flex-1 basis-64 items-center gap-2 rounded-xl border px-3 py-2 text-sm hover:bg-accent/50"
        >
          <Layers className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 truncate">
            {turn.headline ?? t('cockpit.next.reviewFiles', { count: turn.files ?? 0 })}
          </span>
          <span className="shrink-0 font-medium text-primary-ink">{t('cockpit.next.review')}</span>
        </Link>
      )}
      {bench && (
        <Link
          to={bench}
          title={t('cockpit.next.testHint', { branch })}
          onClick={() => rememberBenchReturn(s.id, bench)}
          className="flex shrink-0 items-center gap-2 rounded-xl border px-3 py-2 text-sm hover:bg-accent/50 max-sm:flex-1"
        >
          <Smartphone className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="font-medium text-primary-ink">{t('cockpit.next.test')}</span>
        </Link>
      )}
    </div>
  );
}
