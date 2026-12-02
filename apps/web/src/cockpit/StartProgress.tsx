import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Spinner } from '@/components/loading';
import type { StartStep } from '@/lib/workflowApi';

/** The steps a card start went through, live: done ones ticked, the current one spinning. */
export function StartProgress({ steps, running }: { steps: StartStep[]; running: boolean }) {
  const { t } = useTranslation();
  if (steps.length === 0) return null;
  return (
    <ol
      aria-label={t('cockpit.startProgress.label')}
      aria-live="polite"
      className="grid gap-1 text-xs text-muted-foreground"
    >
      {steps.map((s, i) => {
        const current = running && i === steps.length - 1 && s.stage !== 'done';
        return (
          <li key={s.stage} className="flex items-start gap-1.5">
            {current ? (
              <Spinner className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            ) : (
              <Check className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            )}
            <span className={current ? 'text-foreground' : undefined}>
              {t(`cockpit.startProgress.${s.stage}`, { detail: s.detail ?? '' })}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
