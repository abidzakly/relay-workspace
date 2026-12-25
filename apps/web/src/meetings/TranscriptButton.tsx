import { FileText, KeyRound } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { MeetingTranscript } from '@relay/shared';
import { Spinner } from '@/components/loading';
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/api';
import { useMeetingTranscript } from '@/lib/calendarApi';
import { useConnect } from '@/lib/oauthApi';

/** A Google Meet join link (the room's code is what the transcript is found by). */
export const isMeetLink = (url: string | null) =>
  !!url && /^https:\/\/meet\.google\.com\//i.test(url);

/**
 * "Use the call transcript" under the follow-up notes: reads the Google Meet transcript of the call and hands it to
 * the notes. Asks for the `transcripts` permission the first time; says plainly when there is none to read.
 */
export function TranscriptButton({
  id,
  onText,
}: {
  id: string;
  onText: (text: string, cut: boolean) => void;
}) {
  const { t } = useTranslation();
  const read = useMeetingTranscript();
  const allow = useConnect('google', (s) => s.google.features.includes('transcripts'));
  const r: MeetingTranscript | null = read.data ?? null;
  const run = () =>
    read.mutate(id, {
      onSuccess: (x) => {
        if (x.state === 'ready') onText(x.text, x.cut);
      },
    });

  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" disabled={read.isPending} onClick={run}>
          {read.isPending ? (
            <Spinner className="size-4" />
          ) : (
            <FileText className="size-4" aria-hidden />
          )}
          {read.isPending ? t('meetings.transcript.working') : t('meetings.transcript.button')}
        </Button>
        {r?.state === 'ready' ? (
          <span className="text-xs text-muted-foreground">
            {t('meetings.transcript.ready', { count: r.speakers })}
            {r.cut ? ` ${t('meetings.transcript.cut')}` : ''}
          </span>
        ) : null}
      </div>
      {read.error ? (
        <p role="alert" className="text-xs text-destructive">
          {describeError(read.error)}
        </p>
      ) : null}
      {r && r.state !== 'ready' ? (
        <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          {t(`meetings.transcript.states.${r.state}`)}
          {r.state === 'allow' ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-auto gap-1 px-1 py-0 text-xs"
              disabled={allow.start.isPending || allow.waiting}
              onClick={() => allow.start.mutate('transcripts')}
            >
              <KeyRound className="size-3.5" aria-hidden />
              {allow.waiting ? t('meetings.add.inviteWaiting') : t('meetings.people.allow')}
            </Button>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
