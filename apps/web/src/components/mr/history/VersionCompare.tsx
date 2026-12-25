import { useTranslation } from 'react-i18next';
import type { VersionRef } from '@relay/shared';
import { LoadingBlock, SkeletonCode } from '@/components/loading';
import { describeError } from '@/lib/api';
import { useVersionCompare } from '@/lib/mrApi';
import { DiffSlice } from './DiffSlice';

/** What changed between two diff versions of the MR (optionally one file): GitLab's "Compare changes". */
export function VersionCompare({
  repo,
  iid,
  at,
  path,
  anchorPrefix,
}: {
  repo: string;
  iid: number;
  at: VersionRef;
  path?: string;
  anchorPrefix: string;
}) {
  const { t } = useTranslation();
  const q = useVersionCompare(repo, iid, at, path);
  if (q.isPending)
    return (
      <LoadingBlock
        label={t('mrDetail.lineChange.loading')}
        skeleton={<SkeletonCode count={6} />}
        className="[&_p]:text-xs"
      />
    );
  if (q.error)
    return (
      <p className="text-xs text-destructive">
        {t('mrDetail.lineChange.error')}: {describeError(q.error)}
      </p>
    );
  if (q.data.files.length === 0)
    return <p className="text-xs text-muted-foreground">{t('mrDetail.lineChange.empty')}</p>;
  return <DiffSlice files={q.data.files} anchorPrefix={anchorPrefix} />;
}
