import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ClipboardList, Copy, CornerDownRight } from 'lucide-react';
import type { PlanPoint, PlanStatus } from '@relay/shared';
import { Markdown } from '@/components/Markdown';
import { cn } from '@/lib/utils';

const STATUS_TONE: Record<PlanStatus, string> = {
  draft: 'border-primary/40 text-primary',
  approved: 'border-success/40 text-success',
  revised: 'border-warning/40 text-warning',
  rejected: 'border-destructive/40 text-destructive',
  cancelled: 'text-muted-foreground',
};

/** The turns a plan spans (the same text as a key point's). */
function Turns({ from, to }: { from: number; to: number }) {
  const { t } = useTranslation();
  return (
    <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
      {to > from
        ? t('chatView.keyPoints.turnsRange', { from, to })
        : t('chatView.keyPoints.turns', { from })}
    </span>
  );
}

function StatusBadge({ status }: { status: PlanStatus }) {
  const { t } = useTranslation();
  return (
    <span
      className={cn('shrink-0 rounded-full border px-1.5 text-2xs leading-4', STATUS_TONE[status])}
    >
      {t(`chatView.keyPoints.plans.status.${status}`)}
    </span>
  );
}

/**
 * The chat's plans, pinned above the AI's key points: every plan the agent proposed with its status, read from the
 * transcript. Opening one shows the plan, the questions answered before it and its earlier versions.
 */
export function PlanList({
  plans,
  activeTurn,
  onJump,
}: {
  plans: readonly PlanPoint[];
  activeTurn: number;
  onJump: (turnFrom: number, turnTo: number) => void;
}) {
  const { t } = useTranslation();
  const [openId, setOpenId] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  if (!plans.length) return null;

  const copy = (p: PlanPoint) => {
    void navigator.clipboard.writeText(p.text).then(() => {
      setCopied(p.id);
      setTimeout(() => setCopied((c) => (c === p.id ? null : c)), 1500);
    });
  };

  return (
    <section aria-label={t('chatView.keyPoints.plans.title')} className="grid gap-0.5 pb-2">
      <h3 className="px-2 pb-0.5 text-2xs font-medium tracking-wide text-muted-foreground uppercase">
        {t('chatView.keyPoints.plans.title')}
      </h3>
      <ol className="grid gap-0.5">
        {[...plans].reverse().map((p) => {
          const open = openId === p.id;
          const active = activeTurn >= p.turnFrom && activeTurn <= p.turnTo;
          return (
            <li key={p.id} className="grid">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpenId(open ? null : p.id)}
                className={cn(
                  'rounded-md px-2 py-1.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  open || active ? 'bg-accent/70' : 'hover:bg-accent/50',
                )}
              >
                <span className="flex min-w-0 items-start gap-2">
                  <ClipboardList
                    className="mt-0.5 size-3.5 shrink-0 text-primary"
                    aria-label={t('chatView.keyPoints.plans.kind')}
                  />
                  {/* The agent's own heading: shown as written. */}
                  <span className="min-w-0 flex-1 text-sm leading-snug text-foreground/85">
                    {p.title}
                  </span>
                  <StatusBadge status={p.status} />
                </span>
                <span className="mt-0.5 flex items-center gap-2 pl-5.5">
                  <Turns from={p.turnFrom} to={p.turnTo} />
                  {p.versions.length > 0 && (
                    <span className="text-2xs text-muted-foreground">
                      {t('chatView.keyPoints.plans.versionCount', {
                        count: p.versions.length + 1,
                      })}
                    </span>
                  )}
                </span>
              </button>
              {open && (
                <div className="grid gap-2 pt-1 pb-2 pl-7">
                  <div className="flex flex-wrap gap-1">
                    <Chip onClick={() => onJump(p.turnFrom, p.turnTo)}>
                      <CornerDownRight className="size-3" aria-hidden />
                      {t('chatView.keyPoints.plans.jump')}
                    </Chip>
                    <Chip onClick={() => copy(p)}>
                      {copied === p.id ? (
                        <Check className="size-3" aria-hidden />
                      ) : (
                        <Copy className="size-3" aria-hidden />
                      )}
                      {copied === p.id
                        ? t('chatView.keyPoints.plans.copied')
                        : t('chatView.keyPoints.plans.copy')}
                    </Chip>
                  </div>
                  {/* AI output: shown as written. */}
                  <Markdown
                    source={p.text}
                    className="ck-prose max-h-96 overflow-y-auto rounded-md bg-muted/50 px-2.5 py-2 text-xs"
                  />
                  {p.decisions.length > 0 && (
                    <div className="grid gap-1">
                      <h4 className="text-2xs font-medium text-muted-foreground">
                        {t('chatView.keyPoints.plans.decisions')}
                      </h4>
                      <ul className="grid gap-1">
                        {p.decisions.map((d, i) => (
                          <li key={i} className="text-xs leading-snug">
                            <span className="text-muted-foreground">{d.question}</span>
                            <span className="block font-medium text-foreground/90">
                              → {d.answer}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {p.versions.length > 0 && (
                    <div className="grid gap-1">
                      <h4 className="text-2xs font-medium text-muted-foreground">
                        {t('chatView.keyPoints.plans.earlier')}
                      </h4>
                      <ol className="grid gap-1">
                        {p.versions.map((v, i) => (
                          <li key={v.askId}>
                            <details className="text-xs">
                              <summary className="flex cursor-pointer items-center gap-2 text-muted-foreground">
                                <span>{t('chatView.keyPoints.plans.version', { n: i + 1 })}</span>
                                <StatusBadge status={v.status} />
                                <Turns from={v.turn} to={v.turn} />
                              </summary>
                              <Markdown
                                source={v.text}
                                className="ck-prose mt-1 max-h-72 overflow-y-auto rounded-md bg-muted/30 px-2.5 py-2 text-xs"
                              />
                            </details>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Chip({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {children}
    </button>
  );
}
