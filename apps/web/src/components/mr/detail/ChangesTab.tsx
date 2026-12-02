import { ScanSearch } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Spinner } from '@/components/loading';
import { DiffSlice } from '@/components/mr/history/DiffSlice';
import { describeError } from '@/lib/api';
import { reviewLink, useMrReview } from '@/lib/reviewApi';

/**
 * The MR's changes, read-only, with the Code Reviewer's diff. Commenting on lines stays in the Code Reviewer: one
 * button away. Read only when the tab opens.
 */
export function ChangesTab({ repo, iid }: { repo: string; iid: number }) {
  const { t } = useTranslation();
  const { pathname, search } = useLocation();
  const q = useMrReview(repo, iid);
  const files = q.data?.files ?? [];
  const add = files.reduce((n, f) => n + f.additions, 0);
  const del = files.reduce((n, f) => n + f.deletions, 0);
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-xs text-muted-foreground tabular-nums">
          {q.data && t('mrDetail.commits.files', { count: files.length, add, del })}
        </span>
        <Link
          {...reviewLink(repo, iid, `${pathname}${search}`, 'MR detail')}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-hairline px-3 text-xs font-medium hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-[0.97] motion-reduce:active:scale-100"
        >
          <ScanSearch aria-hidden className="size-3.5" />
          {t('mrDetail.changes.review')}
        </Link>
      </div>
      {q.isPending && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="size-4" /> {t('mrDetail.changes.loading')}
        </p>
      )}
      {q.error && (
        <Alert variant="destructive">
          <AlertTitle>{t('mrDetail.changes.error')}</AlertTitle>
          <AlertDescription>{describeError(q.error)}</AlertDescription>
        </Alert>
      )}
      {q.data?.errors.map((message) => (
        <Alert key={message} variant="warning">
          <AlertDescription className="break-words">{message}</AlertDescription>
        </Alert>
      ))}
      {q.data &&
        (files.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('mrDetail.files.none')}</p>
        ) : (
          <DiffSlice files={files} anchorPrefix="mr-changes" />
        ))}
      {q.data?.truncated && (
        <p className="text-xs text-muted-foreground">{t('mrDetail.commits.truncated')}</p>
      )}
    </div>
  );
}
