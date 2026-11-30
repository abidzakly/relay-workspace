import type { MrSquashConflict, MrSquashMode } from '@relay/shared';
import { GitBranch, Layers, ShieldAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Spinner } from '@/components/loading';
import { safeHref } from '@/lib/utils';
import { CommitList } from './CommitList';

/**
 * Create MR met branches built on this one while squashing to one commit. Shows the branch's commits and those
 * branches, and lets the user squash and restack them (only while none has an open MR) or keep the commits.
 */
export function SquashChoiceDialog({
  conflict,
  commitCount,
  pending,
  onChoose,
  onClose,
}: {
  conflict: MrSquashConflict | null;
  commitCount: number;
  pending: MrSquashMode | null;
  onChoose: (mode: Exclude<MrSquashMode, 'squash'>) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const busy = pending !== null;
  const blocked = conflict?.children.filter((c) => c.mrIid !== null) ?? [];
  return (
    <Dialog open={conflict !== null} onOpenChange={(o) => !o && !busy && onClose()}>
      {conflict && (
        <DialogContent
          onInteractOutside={(e) => busy && e.preventDefault()}
          onEscapeKeyDown={(e) => busy && e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>{t('mrCreate.squash.title', { count: commitCount })}</DialogTitle>
            <DialogDescription>{t('mrCreate.squash.intro')}</DialogDescription>
          </DialogHeader>

          <section className="grid gap-2">
            <p className="text-sm font-medium">{t('mrCreate.squash.commits')}</p>
            <div className="rounded-xl bg-muted/50 p-3">
              <CommitList commits={conflict.commits} total={commitCount} />
            </div>
          </section>

          <section className="grid gap-2">
            <p className="text-sm font-medium">{t('mrCreate.squash.children')}</p>
            <ul className="grid gap-1.5">
              {conflict.children.map((c) => (
                <li key={c.branch} className="flex min-w-0 items-baseline gap-2 text-sm">
                  <GitBranch className="size-3.5 shrink-0 self-center text-muted-foreground" />
                  <span className="min-w-0 flex-1 font-mono text-xs [overflow-wrap:anywhere]">
                    {c.branch}
                  </span>
                  {c.mrIid !== null ? (
                    <a
                      href={safeHref(c.mrUrl ?? '') ?? undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 text-xs text-warning underline"
                    >
                      {t('mrCreate.squash.mr', { iid: c.mrIid })}
                    </a>
                  ) : (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {t('mrCreate.squash.noMr')}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section className="grid gap-3">
            <div className="grid gap-1">
              <Button
                variant={conflict.canRestack ? 'default' : 'outline'}
                disabled={busy || !conflict.canRestack}
                onClick={() => onChoose('restack')}
              >
                {pending === 'restack' ? (
                  <Spinner className="size-4" />
                ) : (
                  <Layers className="size-4" />
                )}
                {t('mrCreate.squash.restack')}
              </Button>
              {conflict.canRestack ? (
                <p className="text-xs text-muted-foreground">
                  {t('mrCreate.squash.restackHint', { count: conflict.children.length })}
                </p>
              ) : (
                blocked.map((c) => (
                  <p key={c.branch} className="flex items-start gap-1.5 text-xs text-warning">
                    <ShieldAlert className="mt-0.5 size-3.5 shrink-0" />
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {t('mrCreate.squash.restackBlocked', { branch: c.branch, iid: c.mrIid })}
                    </span>
                  </p>
                ))
              )}
            </div>
            <div className="grid gap-1">
              <Button
                variant={conflict.canRestack ? 'outline' : 'default'}
                disabled={busy}
                onClick={() => onChoose('keep')}
              >
                {pending === 'keep' && <Spinner className="size-4" />}
                {t('mrCreate.squash.keep', { count: commitCount })}
              </Button>
              <p className="text-xs text-muted-foreground">{t('mrCreate.squash.keepHint')}</p>
            </div>
          </section>

          <DialogFooter>
            <Button variant="ghost" disabled={busy} onClick={onClose}>
              {t('mrCreate.squash.cancel')}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
