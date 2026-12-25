import { ExternalLink, GitPullRequest, History, NotebookText, SquareKanban } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Meeting, MeetingBriefPoint } from '@relay/shared';
import { Spinner } from '@/components/loading';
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
import { useMakeBrief, useMeetingBrief } from '@/lib/calendarApi';
import { MeetingAiProgress, useMeetingAiProgress } from './AiProgress';
import { useAiStatus } from '@/lib/cockpitApi';
import { GeneratedBy } from '@/components/GeneratedBy';

type BriefMeeting = Pick<Meeting, 'id' | 'title'>;

/** AI is set up: the brief, follow-up and message buttons show only then. */
export function useAiOn(): boolean {
  return (useAiStatus().data?.engine ?? 'none') !== 'none';
}

/** "Brief" on a meeting card: an icon that opens the brief. Hidden when no AI engine is set. */
export function BriefAction({ m }: { m: BriefMeeting }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!useAiOn()) return null;
  return (
    <>
      <Button
        size="icon"
        variant="ghost"
        aria-label={t('meetings.brief.open', { name: m.title })}
        title={t('meetings.brief.open', { name: m.title })}
        onClick={() => setOpen(true)}
      >
        <NotebookText className="size-4" aria-hidden />
      </Button>
      <BriefDialog m={m} open={open} onOpenChange={setOpen} />
    </>
  );
}

/**
 * A few points to read before a meeting, gathered by Relay (MRs, cards, earlier notes) and written by the AI. Made
 * only on a click; kept per occurrence, so opening it again costs nothing.
 */
export function BriefDialog({
  m,
  open,
  onOpenChange,
}: {
  m: BriefMeeting;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">{open ? <BriefBody m={m} /> : null}</DialogContent>
    </Dialog>
  );
}

const KIND_ICON = { mr: GitPullRequest, card: SquareKanban, notes: History } as const;

function BriefBody({ m }: { m: BriefMeeting }) {
  const { t } = useTranslation();
  const kept = useMeetingBrief(m.id, true);
  const make = useMakeBrief();
  const brief = kept.data?.brief ?? null;
  const [progressId, setProgressId] = useState<string | null>(null);
  const steps = useMeetingAiProgress(progressId);
  const run = (fresh: boolean) => {
    const pid = crypto.randomUUID();
    setProgressId(pid);
    make.mutate({
      id: m.id,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      fresh,
      progressId: pid,
    });
  };
  const time = (ms: number) =>
    new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(ms);
  const looked = brief
    ? `${t('meetings.brief.looked', { mrs: brief.looked.mrs, cards: brief.looked.cards })}${brief.looked.notes ? ` ${t('meetings.brief.lookedNotes')}` : ''}`
    : null;

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{t('meetings.brief.title')}</DialogTitle>
        <DialogDescription>
          <span className="font-medium text-foreground">{m.title}</span>
          {' · '}
          {t('meetings.brief.lede')}
        </DialogDescription>
      </DialogHeader>

      {kept.isLoading ? (
        <Spinner className="size-4" />
      ) : brief ? (
        <div className="grid gap-2">
          <ul className="grid gap-2">
            {brief.points.map((p, i) => (
              <Point key={i} p={p} />
            ))}
          </ul>
          {brief.looked.mrs + brief.looked.cards === 0 && !brief.looked.notes ? (
            <p className="text-xs text-muted-foreground">{t('meetings.brief.nothingFound')}</p>
          ) : null}
          {brief.generatedBy ? (
            <div className="grid gap-0.5">
              <GeneratedBy
                by={{ ...brief.generatedBy, at: brief.generatedBy.at ?? brief.madeAt }}
              />
              {looked ? <p className="text-2xs text-muted-foreground">{looked}</p> : null}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t('meetings.brief.made', { when: time(brief.madeAt) })}
              {looked ? ` · ${looked}` : ''}
            </p>
          )}
        </div>
      ) : null}

      <MeetingAiProgress steps={steps} running={make.isPending} />

      {make.error ? (
        <p role="alert" className="text-sm text-destructive">
          {describeError(make.error)}
        </p>
      ) : null}

      <DialogFooter>
        <Button
          onClick={() => run(!!brief)}
          disabled={make.isPending || kept.isLoading}
          variant={brief ? 'outline' : 'default'}
        >
          {make.isPending ? <Spinner className="size-4" /> : null}
          {make.isPending
            ? t('meetings.brief.working')
            : brief
              ? t('meetings.brief.again')
              : t('meetings.brief.make')}
        </Button>
      </DialogFooter>
    </div>
  );
}

function Point({ p }: { p: MeetingBriefPoint }) {
  const { t } = useTranslation();
  const Icon = p.kind ? KIND_ICON[p.kind] : null;
  return (
    <li className="flex gap-2 rounded-lg border border-hairline px-3 py-2 text-sm">
      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
      <div className="grid min-w-0 gap-1">
        <span>{p.text}</span>
        {p.kind && Icon ? (
          <span className="inline-flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
            <Icon className="size-3.5 shrink-0" aria-hidden />
            <span className="shrink-0">{t(`meetings.brief.kinds.${p.kind}`)}</span>
            {p.label ? <span className="truncate">· {p.label}</span> : null}
            {p.url ? (
              <a
                href={p.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 items-center underline-offset-4 hover:text-foreground hover:underline"
                aria-label={p.label ?? t(`meetings.brief.kinds.${p.kind}`)}
              >
                <ExternalLink className="size-3.5" aria-hidden />
              </a>
            ) : null}
          </span>
        ) : null}
      </div>
    </li>
  );
}
