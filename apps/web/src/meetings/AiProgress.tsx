import { Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MeetingAiStage } from '@relay/shared';
import { Spinner } from '@/components/loading';
import { getEventStream } from '@/lib/sse';

export interface MeetingAiStep {
  stage: MeetingAiStage;
  count: number;
  of: number;
  detail: string;
  /** When the page heard of it, for the time the step has been running. */
  at: number;
}

/** The steps a brief or follow-up reported so far, live, for the request sent with this `progressId` (null = none). */
export function useMeetingAiProgress(progressId: string | null): MeetingAiStep[] {
  const [steps, setSteps] = useState<MeetingAiStep[]>([]);
  useEffect(() => {
    setSteps([]);
    if (!progressId) return;
    return getEventStream().subscribe((e) => {
      if (e.type !== 'meeting.ai.progress' || e.progressId !== progressId) return;
      setSteps((prev) =>
        prev.some((s) => s.stage === e.stage)
          ? prev
          : [
              ...prev,
              {
                stage: e.stage,
                count: e.count ?? 0,
                of: e.of ?? 0,
                detail: e.detail ?? '',
                at: Date.now(),
              },
            ],
      );
    });
  }, [progressId]);
  return steps;
}

/** The text of a step: earlier notes read differently found or not. */
const keyOf = (s: MeetingAiStep) =>
  s.stage === 'notes' ? (s.count > 0 ? 'notesFound' : 'notesNone') : s.stage;

/** Seconds since `from`, ticking while `on`. */
function useSeconds(from: number | null, on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on || from === null) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [from, on]);
  return from === null ? 0 : Math.max(0, Math.round((now - from) / 1000));
}

/**
 * What a brief or follow-up has done so far: each step Relay finished ticked with what it found, the current one
 * spinning with how long it has taken. Shown while the request runs, so a long AI answer is not a silent wait.
 */
export function MeetingAiProgress({
  steps,
  running,
}: {
  steps: MeetingAiStep[];
  running: boolean;
}) {
  const { t } = useTranslation();
  const last = steps.at(-1) ?? null;
  const live = running && last !== null && last.stage !== 'done';
  const seconds = useSeconds(live ? last.at : null, live);
  if (!running || steps.length === 0) return null;
  const shown = steps.filter((s) => s.stage !== 'done');
  return (
    <ol
      aria-label={t('meetings.progress.label')}
      aria-live="polite"
      className="grid gap-1 rounded-lg border border-hairline px-3 py-2 text-xs text-muted-foreground"
    >
      {shown.map((s, i) => {
        const current = live && i === shown.length - 1;
        return (
          <li key={s.stage} className="flex items-start gap-1.5">
            {current ? (
              <Spinner className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            ) : (
              <Check className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            )}
            <span className={current ? 'text-foreground' : undefined}>
              {t(`meetings.progress.${keyOf(s)}`, { count: s.count, of: s.of, detail: s.detail })}
              {current && seconds >= 2 ? (
                <span className="tabular-nums text-muted-foreground">
                  {' · '}
                  {t('meetings.progress.seconds', { count: seconds })}
                </span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
