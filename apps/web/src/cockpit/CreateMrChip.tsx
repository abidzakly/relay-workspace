import { GitPullRequestCreate } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useWorkspaces, useWsStatus } from '@/lib/cockpitApi';
import { mrCreatePath, useReadyForMr } from '@/lib/mrCreateApi';
import type { SessionView } from '@/lib/sessionApi';

/**
 * "Create MR": the session's branch is pushed and has no MR yet (it is in the "Ready for MR" list), so the next step
 * is one press away. Gone once the MR exists. Nothing for a session that already works on an MR.
 */
export function CreateMrChip({ s }: { s: SessionView }) {
  const { t } = useTranslation();
  const workspaces = useWorkspaces();
  const status = useWsStatus(s.mr ? null : s.workspaceId);
  const ready = useReadyForMr();
  if (s.mr) return null;
  const repoId = (workspaces.data ?? []).find((w) => w.id === s.workspaceId)?.repoId;
  const branch = status.data?.branch;
  if (!repoId || !branch) return null;
  const item = (ready.data?.items ?? []).find((it) => it.repoId === repoId && it.branch === branch);
  if (!item) return null;
  return (
    <Link
      to={mrCreatePath(repoId, branch)}
      title={t('cockpit.createMrChip.title', { branch })}
      className="inline-flex h-7 min-w-0 items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2.5 text-xs font-medium text-primary hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <GitPullRequestCreate className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">{t('cockpit.createMrChip.label')}</span>
    </Link>
  );
}
