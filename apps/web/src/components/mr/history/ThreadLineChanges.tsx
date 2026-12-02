import { ChevronDown, GitCompareArrows } from 'lucide-react';
import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { ThreadLineChange } from '@relay/shared';
import { useUserLabel } from '@/components/MrBits';
import { TimeAgo } from '@/components/TimeAgo';
import { cn } from '@/lib/utils';
import { VersionCompare } from './VersionCompare';

function Change({
  c,
  repo,
  iid,
  path,
}: {
  c: ThreadLineChange;
  repo: string;
  iid: number;
  path: string | undefined;
}) {
  const { t } = useTranslation();
  const userLabel = useUserLabel();
  const [open, setOpen] = useState(false);
  const who = c.authorName ?? (c.author ? userLabel(c.author) : t('mrDetail.activity.someone'));
  return (
    <li className="grid min-w-0 gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <GitCompareArrows aria-hidden className="size-3.5 shrink-0 text-primary-ink" />
        <span className="min-w-0">
          <Trans
            i18nKey={
              c.version !== null
                ? 'mrDetail.lineChange.changed'
                : 'mrDetail.lineChange.changedNoVersion'
            }
            values={{ who, version: c.version }}
            components={[<span key="who" className="font-medium text-foreground" />]}
          />{' '}
          · <TimeAgo at={c.at} />
        </span>
        {c.compare && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className="inline-flex items-center gap-1 rounded-control px-1.5 py-0.5 font-medium text-primary-ink hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {open ? t('mrDetail.lineChange.hide') : t('mrDetail.lineChange.compare')}
            <ChevronDown
              aria-hidden
              className={cn('size-3.5 transition-transform duration-200', open && 'rotate-180')}
            />
          </button>
        )}
      </div>
      {open && c.compare && (
        <VersionCompare
          repo={repo}
          iid={iid}
          at={c.compare}
          {...(path ? { path } : {})}
          anchorPrefix={`mr-line-${c.noteId}`}
        />
      )}
    </li>
  );
}

/** GitLab's "X changed this line in version N of the diff · Compare changes", inside a diff thread. */
export function ThreadLineChanges({
  changes,
  repo,
  iid,
  path,
}: {
  changes: readonly ThreadLineChange[];
  repo: string;
  iid: number;
  /** The thread's file: the comparison shows only it. */
  path: string | undefined;
}) {
  if (changes.length === 0) return null;
  return (
    <ul className="grid min-w-0 gap-2 border-b border-hairline bg-primary/5 px-3 py-2 sm:px-4">
      {changes.map((c) => (
        <Change key={c.noteId} c={c} repo={repo} iid={iid} path={path} />
      ))}
    </ul>
  );
}
