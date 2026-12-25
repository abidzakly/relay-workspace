import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { CornerDownRight, RotateCw, Sparkles, TriangleAlert } from 'lucide-react';
import type { MrOrderResult } from '@relay/shared';
import { AiInfo } from '@/components/AiInfo';
import { Badge } from '@/components/Badge';
import { GeneratedBy } from '@/components/GeneratedBy';
import { Spinner } from '@/components/loading';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { describeError } from '@/lib/api';
import { useMrOrder } from '@/lib/workflowApi';

const KIND_BADGE: Record<MrOrderResult['links'][number]['kind'], 'secondary' | 'outline'> = {
  stack: 'secondary',
  target: 'secondary',
  files: 'outline',
  code: 'outline',
};

/**
 * MR inbox "Merge order": asks the AI in which order to merge one repo's open MRs. Stacks and branch targets from git
 * always hold; the AI adds links from shared files and code, and ranks the rest. Advisory only: merging still goes
 * through each MR's own checks.
 */
export function MrOrderDialog({
  open,
  onOpenChange,
  repos,
  initialRepo,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  repos: readonly { id: string; name: string; openCount: number }[];
  initialRepo: string;
}) {
  const { t } = useTranslation();
  const [repo, setRepo] = useState(initialRepo || repos[0]?.id || '');
  const order = useMrOrder();
  const result = order.data?.repoId === repo ? order.data : undefined;
  const analyze = (fresh: boolean) => order.mutate({ repoId: repo, ...(fresh ? { fresh } : {}) });
  const parentsOf = (iid: number) => (result?.links ?? []).filter((l) => l.iid === iid);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('mrInbox.order.title')}</DialogTitle>
          <DialogDescription>{t('mrInbox.order.description')}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-end gap-2">
          <div className="grid min-w-0 flex-1 gap-1">
            <Label htmlFor="mr-order-repo">{t('mrInbox.filters.repo')}</Label>
            <Select
              id="mr-order-repo"
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
              disabled={order.isPending}
            >
              {repos.map((r) => (
                <option key={r.id} value={r.id}>
                  {t('mrInbox.order.repoOption', { name: r.name, count: r.openCount })}
                </option>
              ))}
            </Select>
          </div>
          <Button disabled={!repo || order.isPending} onClick={() => analyze(!!result)}>
            {order.isPending ? <Spinner /> : result ? <RotateCw /> : <Sparkles />}
            {order.isPending
              ? t('mrInbox.order.analyzing')
              : result
                ? t('mrInbox.order.again')
                : t('mrInbox.order.analyze')}
          </Button>
          <AiInfo feature="mr-order" className="self-center" />
        </div>

        {order.error && <p className="text-sm text-destructive">{describeError(order.error)}</p>}

        {result && (
          <div className="grid gap-4">
            <p className="text-sm">{result.summary}</p>
            <ol className="grid gap-2">
              {result.order.map((m, i) => (
                <li
                  key={m.iid}
                  className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-surface border bg-card p-3"
                >
                  <span className="row-span-3 font-mono text-sm text-muted-foreground tabular-nums">
                    {i + 1}.
                  </span>
                  <p className="flex flex-wrap items-center gap-1.5 text-sm">
                    <Link
                      to={`/mrs/${result.repoId}/${m.iid}`}
                      onClick={() => onOpenChange(false)}
                      className="font-medium underline-offset-4 hover:underline"
                    >
                      !{m.iid} {m.title}
                    </Link>
                    {m.draft && <Badge variant="outline">{t('mrInbox.order.draft')}</Badge>}
                    {m.hasConflicts && (
                      <Badge variant="destructive">{t('mrInbox.order.conflicts')}</Badge>
                    )}
                  </p>
                  <p className="font-mono text-2xs break-all text-muted-foreground">
                    {m.sourceBranch} → {m.targetBranch}
                  </p>
                  <div className="grid gap-1 text-xs text-muted-foreground">
                    {m.reason && <p>{m.reason}</p>}
                    {parentsOf(m.iid).map((l) => (
                      <p key={l.afterIid} className="flex flex-wrap items-center gap-1.5">
                        <CornerDownRight aria-hidden className="size-3.5 shrink-0" />
                        <span>{t('mrInbox.order.after', { iid: l.afterIid })}</span>
                        <Badge variant={KIND_BADGE[l.kind]}>
                          {t(`mrInbox.order.kind.${l.kind}`)}
                        </Badge>
                        <span className="min-w-0">{l.reason}</span>
                      </p>
                    ))}
                  </div>
                </li>
              ))}
            </ol>

            {result.risks.length > 0 && (
              <section className="grid gap-1.5">
                <h3 className="flex items-center gap-1.5 text-sm font-medium">
                  <TriangleAlert aria-hidden className="size-4 text-warning" />
                  {t('mrInbox.order.risks')}
                </h3>
                <ul className="list-disc pl-5 text-sm text-muted-foreground">
                  {result.risks.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </section>
            )}

            {(result.unread.length > 0 || result.skipped > 0) && (
              <p className="text-xs text-muted-foreground">
                {result.unread.length > 0 &&
                  t('mrInbox.order.unread', {
                    list: result.unread.map((i) => `!${i}`).join(', '),
                  })}{' '}
                {result.skipped > 0 && t('mrInbox.order.skipped', { count: result.skipped })}
              </p>
            )}
            <p className="text-xs text-muted-foreground">{t('mrInbox.order.advisory')}</p>
            <GeneratedBy by={result.generatedBy} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
