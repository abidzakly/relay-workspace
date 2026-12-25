import { Check, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Journey, JourneyStop } from './journey';
import './inbox.css';

/** "Pipeline failed", "2 of 3 approved", … for one stop. */
export function useStopText(): (s: JourneyStop) => string {
  const { t } = useTranslation();
  return (s) =>
    // The values are counts and names for the key's placeholders.
    t(
      `mrInbox.journey.why.${s.why.key}`,
      (s.why.values ?? {}) as Record<string, unknown>,
    ) as string;
}

/**
 * Five stops from draft to merge, drawn in ink: done stops filled, the current one ringed, a blocked one red. Each
 * stop names its stage and, under it, what it found ("Pipeline failed", "1 of 2 approved").
 */
export function JourneyTrack({ journey }: { journey: Journey }) {
  const { t } = useTranslation();
  const why = useStopText();
  const n = journey.stops.length;
  // The rail spans the centres of the first and last stop (10% … 90%).
  const reach = Math.min(journey.focus, n - 1) / (n - 1);
  return (
    <ol className="ibx-track" style={{ ['--ibx-fill' as string]: `${reach * 80}%` }}>
      <span aria-hidden className="ibx-track-rail" />
      {reach > 0 && <span aria-hidden className="ibx-track-fill" />}
      {journey.stops.map((s, i) => (
        <li
          key={s.stage}
          className="ibx-stop min-w-0 px-1"
          data-state={s.state}
          aria-current={i === journey.focus ? 'step' : undefined}
        >
          <span aria-hidden className="ibx-node" data-state={s.state}>
            {s.state === 'done' && <Check className="size-2.5" strokeWidth={3} />}
            {s.state === 'blocked' && <X className="size-2.5" strokeWidth={3} />}
          </span>
          <p className="ibx-stop-label type-micro truncate text-muted-foreground">
            {t(`mrInbox.journey.stage.${s.stage}`)}
          </p>
          <p className="mt-0.5 truncate text-center text-2xs text-muted-foreground" title={why(s)}>
            {why(s)}
          </p>
        </li>
      ))}
    </ol>
  );
}
