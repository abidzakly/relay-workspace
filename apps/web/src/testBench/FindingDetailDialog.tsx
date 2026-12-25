import { Bot, CornerDownRight, GitCommitHorizontal, Pencil } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { AcCheck, Finding } from '@relay/shared';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { describeError } from '@/lib/api';
import { evidenceUrl, useUpdateFinding } from '@/lib/testBenchApi';
import { FindingImages } from './FindingImages';
import {
  CheckMeta,
  FindingStatusActions,
  OriginBadge,
  SEVERITY_BADGE,
  STATUS_BADGE,
} from './findingBits';

/** One labelled part of the finding; nothing when it is empty. */
function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="grid gap-1">
      <h3 className="font-mono text-2xs tracking-wide text-muted-foreground uppercase">{label}</h3>
      {children}
    </section>
  );
}

function Text({ value }: { value: string }) {
  return <p className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{value}</p>;
}

/**
 * A finding in full, read only: what the card in the list shortens. Edit opens the Log finding form; the status moves
 * are the card's own (Won't fix, Reopen, Back to retest).
 */
export function FindingDetailDialog({
  f,
  repo,
  branch,
  acText,
  parent,
  followUps = [],
  check,
  headSha = null,
  onOpenChange,
  onEdit,
  onOpenFinding,
  extraActions,
}: {
  f: Finding;
  repo: string;
  branch: string;
  acText: string | null;
  parent?: Finding | undefined;
  followUps?: readonly Finding[];
  /** Its regression check, when it has one. */
  check?: AcCheck | undefined;
  headSha?: string | null;
  onOpenChange: (open: boolean) => void;
  /** Unset: no Edit button (e.g. opened from a Cockpit session). */
  onEdit?: () => void;
  /** Shows another finding (a parent or a follow-up) instead. */
  onOpenFinding?: (id: string) => void;
  /** More buttons in the footer, before Close. */
  extraActions?: ReactNode;
}) {
  const { t } = useTranslation();
  const update = useUpdateFinding(repo, branch);
  const link = (other: Finding, text: string) =>
    onOpenFinding ? (
      <button
        type="button"
        className="min-w-0 truncate text-left underline-offset-2 hover:underline"
        onClick={() => onOpenFinding(other.id)}
      >
        {text}
      </button>
    ) : (
      <span className="min-w-0 truncate">{text}</span>
    );
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="pr-6 [overflow-wrap:anywhere]">{f.title}</DialogTitle>
          <DialogDescription asChild>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <Badge variant={SEVERITY_BADGE[f.severity]}>{f.severity}</Badge>
              <Badge variant={STATUS_BADGE[f.status]}>{t(`testBench.status.${f.status}`)}</Badge>
              {f.source === 'ai' && (
                <Badge variant="outline">
                  <Bot aria-hidden /> {t('testBench.finding.foundByAi')}
                </Badge>
              )}
              <OriginBadge f={f} />
              <span className="text-muted-foreground">
                {t('testBench.detail.logged', {
                  at: new Date(f.createdAt).toLocaleString(),
                })}
              </span>
            </div>
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          {parent && (
            <p className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
              <CornerDownRight aria-hidden className="size-3.5 shrink-0" />
              {link(parent, t('testBench.finding.followUpOf', { title: parent.title }))}
            </p>
          )}
          {(f.status === 'wontfix' || f.status === 'verified') && f.closeNote && (
            <Part label={t('testBench.detail.closeNote')}>
              <Text value={f.closeNote} />
            </Part>
          )}
          {acText && (
            <Part label={t('testBench.findingDialog.ac')}>
              <Text value={acText} />
            </Part>
          )}
          {f.description && (
            <Part label={t('testBench.findingDialog.details')}>
              <Text value={f.description} />
            </Part>
          )}
          {f.steps && (
            <Part label={t('testBench.findingDialog.steps')}>
              <Text value={f.steps} />
            </Part>
          )}
          {(f.expected || f.actual) && (
            <div className="grid gap-4 sm:grid-cols-2">
              {f.expected && (
                <Part label={t('testBench.findingDialog.expected')}>
                  <Text value={f.expected} />
                </Part>
              )}
              {f.actual && (
                <Part label={t('testBench.findingDialog.actual')}>
                  <Text value={f.actual} />
                </Part>
              )}
            </div>
          )}
          {(f.images.length > 0 || f.screenshotPath || f.imagesCleaned) && (
            <Part label={t('testBench.finding.images')}>
              <FindingImages f={f} size="md" />
              {f.screenshotPath && (
                <a
                  href={evidenceUrl(f.screenshotPath)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="justify-self-start text-xs underline"
                >
                  {t('testBench.detail.screenWhenFound')}
                </a>
              )}
              {f.imagesCleaned && f.images.length === 0 && (
                <p className="text-2xs text-muted-foreground">
                  {t('testBench.finding.imagesCleaned')}
                </p>
              )}
            </Part>
          )}
          {f.figma.length > 0 && (
            <Part label="Figma">
              <ul className="grid gap-1 text-sm">
                {f.figma.map((l) => (
                  <li key={l.label} className="flex min-w-0 items-center gap-2">
                    <code className="shrink-0 text-xs">@figma:{l.label}</code>
                    <a
                      href={l.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-w-0 truncate text-xs text-muted-foreground underline"
                    >
                      {l.url}
                    </a>
                  </li>
                ))}
              </ul>
            </Part>
          )}
          {(f.fixCommitSha || check) && (
            <Part label={t('testBench.detail.fix')}>
              {f.fixCommitSha && (
                <p className="flex items-center gap-1.5 text-xs">
                  <GitCommitHorizontal aria-hidden className="size-3.5" />
                  <code>{f.fixCommitSha.slice(0, 12)}</code>
                </p>
              )}
              {check && check.state !== 'untested' && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <Badge variant={check.state === 'pass' ? 'success' : 'warning'}>
                    {t(`testBench.detail.check.${check.state}`)}
                  </Badge>
                  <CheckMeta check={check} headSha={headSha} />
                </div>
              )}
            </Part>
          )}
          {followUps.length > 0 && (
            <Part label={t('testBench.detail.followUps')}>
              <ul className="grid gap-1 text-xs text-muted-foreground">
                {followUps.map((c) => (
                  <li key={c.id} className="flex min-w-0 items-center gap-1">
                    <CornerDownRight aria-hidden className="size-3.5 shrink-0" />
                    {link(
                      c,
                      t('testBench.finding.followUp', {
                        title: c.title,
                        status: t(`testBench.status.${c.status}`),
                      }),
                    )}
                  </li>
                ))}
              </ul>
            </Part>
          )}
          {update.error && (
            <p className="text-sm text-destructive">{describeError(update.error)}</p>
          )}
        </div>

        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <FindingStatusActions f={f} update={update} className="flex flex-wrap gap-1" />
          <div className="flex flex-wrap justify-end gap-2">
            {extraActions}
            {onEdit && (
              <Button type="button" variant="outline" onClick={onEdit}>
                <Pencil className="size-3.5" /> {t('testBench.finding.editShort')}
              </Button>
            )}
            <Button type="button" onClick={() => onOpenChange(false)}>
              {t('testBench.detail.close')}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
