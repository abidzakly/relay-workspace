import { ArrowLeft, GitCompareArrows } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MrHistory, MrVersion } from '@relay/shared';
import { TimeAgo } from '@/components/TimeAgo';
import { cn } from '@/lib/utils';
import { VersionCompare } from './VersionCompare';
import { CommitList } from '@/components/mr/CommitList';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Spinner } from '@/components/loading';
import { describeError } from '@/lib/api';
import { useCommitDiff } from '@/lib/mrApi';
import { DiffSlice } from './DiffSlice';

/**
 * One chip per push (GitLab's diff versions), newest last. Picking a later push shows what it changed against the
 * push before it: "Compare with previous version" without hunting for the system note.
 */
function Versions({ repo, iid, versions }: { repo: string; iid: number; versions: MrVersion[] }) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<number | null>(null);
  const at = picked === null ? -1 : versions.findIndex((v) => v.id === picked);
  const prev = at > 0 ? versions[at - 1] : undefined;
  const cur = at >= 0 ? versions[at] : undefined;
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs text-muted-foreground">{t('mrDetail.commits.versions')}</span>
        {versions.map((v, i) => {
          const on = v.id === picked;
          return (
            <button
              key={v.id}
              type="button"
              disabled={i === 0}
              aria-pressed={on}
              onClick={() => setPicked(on ? null : v.id)}
              title={
                i === 0
                  ? t('mrDetail.commits.firstVersion')
                  : t('mrDetail.commits.compareVersion', { n: v.number, prev: v.number - 1 })
              }
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-full border px-2.5 font-mono text-xs tabular-nums transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-default',
                on
                  ? 'border-primary/40 bg-primary/10 text-primary-ink'
                  : 'border-hairline text-muted-foreground enabled:hover:bg-accent enabled:hover:text-foreground',
              )}
            >
              {i > 0 && <GitCompareArrows aria-hidden className="size-3" />}v{v.number}
              {v.createdAt && (
                <span className="font-sans text-2xs opacity-80">
                  · <TimeAgo at={v.createdAt} />
                </span>
              )}
            </button>
          );
        })}
      </div>
      {cur && prev && (
        <VersionCompare
          repo={repo}
          iid={iid}
          at={{ diffId: cur.id, startSha: prev.headSha }}
          anchorPrefix={`mr-v${cur.number}`}
        />
      )}
    </div>
  );
}

/**
 * The MR's commits, newest first. Picking one shows the diff that commit introduced, in place of the list; "All
 * commits" goes back. `selected` is owned by the drawer so the activity feed can open a commit too.
 */
export function CommitsPanel({
  repo,
  iid,
  history,
  selected,
  onSelect,
}: {
  repo: string;
  iid: number;
  history: MrHistory;
  selected: string | null;
  onSelect: (sha: string | null) => void;
}) {
  const { t } = useTranslation();
  const commit = selected ? history.commits.find((c) => c.id === selected) : undefined;
  const diff = useCommitDiff(repo, iid, commit?.id ?? null);

  if (history.commits.length === 0)
    return <p className="text-sm text-muted-foreground">{t('mrDetail.commits.empty')}</p>;

  if (!commit)
    return (
      <div className="grid min-w-0 gap-4">
        {history.versions.length > 1 && (
          <Versions repo={repo} iid={iid} versions={history.versions} />
        )}
        <p className="text-xs text-muted-foreground">{t('mrDetail.commits.hint')}</p>
        <CommitList commits={history.commits} onSelect={(c) => onSelect(c.id)} />
      </div>
    );

  const files = diff.data?.files ?? [];
  const add = files.reduce((n, f) => n + f.additions, 0);
  const del = files.reduce((n, f) => n + f.deletions, 0);
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          onClick={() => onSelect(null)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-hairline px-2.5 text-xs font-medium hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-[0.97] motion-reduce:active:scale-100"
        >
          <ArrowLeft aria-hidden className="size-3.5" />
          {t('mrDetail.commits.back')}
        </button>
        {diff.data && (
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            {t('mrDetail.commits.files', { count: files.length, add, del })}
          </span>
        )}
      </div>
      <CommitList commits={[commit]} selected={commit.id} />
      {diff.isPending && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="size-4" /> {t('mrDetail.commits.diffLoading')}
        </p>
      )}
      {diff.error && (
        <Alert variant="destructive">
          <AlertTitle>{t('mrDetail.commits.diffError')}</AlertTitle>
          <AlertDescription>{describeError(diff.error)}</AlertDescription>
        </Alert>
      )}
      {diff.data &&
        (files.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('mrDetail.commits.diffEmpty')}</p>
        ) : (
          <DiffSlice key={commit.id} files={files} anchorPrefix={`mr-commit-${commit.shortId}`} />
        ))}
      {diff.data?.truncated && (
        <p className="text-xs text-muted-foreground">{t('mrDetail.commits.truncated')}</p>
      )}
    </div>
  );
}
