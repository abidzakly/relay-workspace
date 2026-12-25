import { Sparkles, Wrench } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Spinner } from '@/components/loading';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { useThreadExplain, useThreadVerdicts } from '@/lib/workflowApi';

/** How many threads "Check all" asks the AI about at once. */
const PARALLEL = 3;

/**
 * Over the open threads, from the AI verdicts they already have (no AI call of its own): several threads the reviewer
 * is right about → fix them all in one agent session; threads nobody asked the AI about yet → check them all, after a
 * confirmation that says how many (each is one AI call), a few at a time.
 */
export function ThreadSuggestionsBar({
  repo,
  iid,
  threads,
  onFix,
}: {
  repo: string;
  iid: number;
  /** The open threads' ids, in order. */
  threads: readonly string[];
  onFix: (ids: readonly string[]) => void;
}) {
  const { t } = useTranslation();
  const { loading, verdicts } = useThreadVerdicts(repo, iid, threads);
  const explain = useThreadExplain();
  const { confirm, confirmDialog } = useConfirm();
  const [progress, setProgress] = useState<{ done: number; total: number; failed: number } | null>(
    null,
  );
  if (loading) return null;
  const needFix = threads.filter((id) => {
    const v = verdicts.get(id)?.verdict;
    return v === 'valid' || v === 'partly';
  });
  const unchecked = threads.filter((id) => !verdicts.get(id));
  const running = progress !== null && progress.done < progress.total;
  if (needFix.length < 2 && unchecked.length === 0 && !progress) return null;

  const checkAll = async () => {
    const ids = [...unchecked];
    const ok = await confirm({
      title: t('mrDetail.suggest.checkAllTitle', { count: ids.length }),
      description: t('mrDetail.suggest.checkAllBody', { count: ids.length }),
      confirmLabel: t('mrDetail.suggest.checkAllConfirm', { count: ids.length }),
    });
    if (!ok) return;
    let done = 0;
    let failed = 0;
    setProgress({ done, total: ids.length, failed });
    const queue = [...ids];
    const worker = async () => {
      for (let id = queue.shift(); id; id = queue.shift()) {
        try {
          await explain.mutateAsync({ repoId: repo, iid, discussionId: id });
        } catch {
          failed += 1;
        }
        done += 1;
        setProgress({ done, total: ids.length, failed });
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, ids.length) }, worker));
  };

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-muted/40 px-3 py-2 text-xs">
      <Sparkles className="size-3.5 shrink-0 text-primary-ink" aria-hidden />
      {needFix.length >= 2 && (
        <Button
          type="button"
          size="sm"
          className="h-7 px-2.5 text-xs"
          onClick={() => onFix(needFix)}
          title={t('mrDetail.suggest.fixAllHint')}
        >
          <Wrench className="size-3.5" aria-hidden />
          {t('mrDetail.suggest.fixAll', { count: needFix.length })}
        </Button>
      )}
      {unchecked.length > 0 && !running && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 px-2.5 text-xs"
          onClick={() => void checkAll()}
          title={t('mrDetail.suggest.checkAllHint')}
        >
          {t('mrDetail.suggest.checkAll', { count: unchecked.length })}
        </Button>
      )}
      {progress && (
        <span className="flex items-center gap-1.5 text-muted-foreground" role="status">
          {running && <Spinner className="size-3.5" aria-hidden />}
          {t('mrDetail.suggest.checked', { done: progress.done, total: progress.total })}
          {progress.failed > 0 && (
            <span className="text-destructive">
              {t('mrDetail.suggest.checkFailed', { count: progress.failed })}
            </span>
          )}
        </span>
      )}
      {confirmDialog}
    </div>
  );
}
