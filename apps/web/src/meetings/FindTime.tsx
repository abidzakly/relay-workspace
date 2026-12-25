import { CalendarSearch } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { FindTimeResult } from '@relay/shared';
import { Spinner } from '@/components/loading';
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/api';
import { useFindTime } from '@/lib/calendarApi';
import { FreeBusyAllow } from './FreeBusyAllow';
import { whenText } from './invite';

const HOUR = 3_600_000;

/**
 * "Find a time" under Start: the next free slots for this length, around every meeting Relay reads and, where their
 * calendars share it, the guests' busy times. A click on a slot sets Start; nothing is saved.
 */
export function FindTime({
  length,
  guests,
  ignore,
  onPick,
}: {
  length: number;
  guests: string[];
  /** The meeting being edited: its own time is not busy. */
  ignore?: string;
  onPick: (start: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const find = useFindTime();
  const r = find.data ?? null;
  const ask = (from?: number) =>
    find.mutate({
      length,
      guests,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...(from ? { from } : {}),
      ...(ignore ? { ignore } : {}),
    });
  // Asked for these guests and this length: a change makes the answer stale.
  const stale =
    !!r &&
    (find.variables?.length !== length || (find.variables?.guests ?? []).join() !== guests.join());

  return (
    <div className="-mt-2 grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={find.isPending}
          onClick={() => ask()}
        >
          {find.isPending ? (
            <Spinner className="size-4" />
          ) : (
            <CalendarSearch className="size-4" aria-hidden />
          )}
          {find.isPending
            ? t('meetings.findTime.working')
            : r && !stale
              ? t('meetings.findTime.again')
              : t('meetings.findTime.button')}
        </Button>
        <span className="text-xs text-muted-foreground">
          {guests.length > 0
            ? t('meetings.findTime.hintGuests', { count: guests.length })
            : t('meetings.findTime.hint')}
        </span>
      </div>

      {find.error ? (
        <p role="alert" className="text-sm text-destructive">
          {describeError(find.error)}
        </p>
      ) : null}

      {r && !stale ? (
        <div className="grid gap-2 rounded-control border border-hairline p-3">
          {r.slots.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('meetings.findTime.none')}</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {r.slots.map((s) => (
                <Button
                  key={s.start}
                  type="button"
                  size="sm"
                  variant="secondary"
                  title={s.tight ? t('meetings.findTime.tight') : undefined}
                  onClick={() => onPick(s.start)}
                >
                  {whenText(i18n.language, s.start, s.end)}
                  {s.tight ? (
                    <span className="text-muted-foreground">
                      {' · '}
                      {t('meetings.findTime.tightShort')}
                    </span>
                  ) : null}
                </Button>
              ))}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={find.isPending}
                onClick={() => ask((r.slots.at(-1)?.end ?? r.to) + HOUR)}
              >
                {t('meetings.findTime.later')}
              </Button>
            </div>
          )}
          <GuestsLine r={r} />
          {r.guests.some((g) => g.state === 'unknown') ? (
            <FreeBusyAllow count={r.guests.filter((g) => g.state === 'unknown').length} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Whose calendars were read, and whose were not (their time is not guessed). */
function GuestsLine({ r }: { r: FindTimeResult }) {
  const { t } = useTranslation();
  if (r.guests.length === 0) {
    return <p className="text-xs text-muted-foreground">{t('meetings.findTime.onlyYou')}</p>;
  }
  const read = r.guests.filter((g) => g.state === 'checked');
  const hidden = r.guests.filter((g) => g.state === 'hidden').map((g) => g.email);
  const unknown = r.guests.filter((g) => g.state === 'unknown').map((g) => g.email);
  return (
    <p className="text-xs text-muted-foreground">
      {t('meetings.findTime.read', { count: read.length, all: r.guests.length })}
      {hidden.length > 0
        ? ` ${t('meetings.findTime.notShared', { names: hidden.join(', ') })}`
        : ''}
      {unknown.length > 0
        ? ` ${t('meetings.findTime.notAsked', { names: unknown.join(', ') })}`
        : ''}
    </p>
  );
}
