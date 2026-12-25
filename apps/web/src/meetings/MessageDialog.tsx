import { Check, Copy, Mail, MessageSquareText } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MEETING_MESSAGE_KINDS, type AiGeneratedBy, type Meeting } from '@relay/shared';
import { AiInfo } from '@/components/AiInfo';
import { Dropdown } from '@/components/Dropdown';
import { Field } from '@/components/Field';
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
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { describeError } from '@/lib/api';
import { useMeetingMessage } from '@/lib/calendarApi';
import { GeneratedBy } from '@/components/GeneratedBy';
import { useAiStatus } from '@/lib/cockpitApi';
import { copyText } from './meetStore';
import { toastCopied } from '@/components/toast';

type Kind = (typeof MEETING_MESSAGE_KINDS)[number];
const LATE_MINUTES = [5, 10, 15, 30];

/**
 * "Write a message" on a meeting: running late, can't make it, or move it, drafted by the AI in the user's language.
 * Copy it into a chat, or open an e-mail to the guests. Relay sends nothing itself.
 */
export function MessageAction({ m }: { m: Pick<Meeting, 'title' | 'start' | 'end' | 'guests'> }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const aiOn = (useAiStatus().data?.engine ?? 'none') !== 'none';
  if (!aiOn) return null;
  return (
    <>
      <Button
        size="icon"
        variant="ghost"
        aria-label={t('meetings.message.open', { name: m.title })}
        title={t('meetings.message.open', { name: m.title })}
        onClick={() => setOpen(true)}
      >
        <MessageSquareText className="size-4" aria-hidden />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">{open ? <MessageForm m={m} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

function MessageForm({ m }: { m: Pick<Meeting, 'title' | 'start' | 'end' | 'guests'> }) {
  const { t } = useTranslation();
  const write = useMeetingMessage();
  const [kind, setKind] = useState<Kind>('late');
  const [minutes, setMinutes] = useState(10);
  const [extra, setExtra] = useState('');
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const [by, setBy] = useState<AiGeneratedBy | null>(null);
  const [copied, setCopied] = useState(false);
  const guests = m.guests.map((g) => g.email);

  const run = () =>
    write.mutate(
      {
        kind,
        title: m.title,
        start: m.start,
        end: m.end,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        minutes,
        extra,
      },
      {
        onSuccess: (r) => {
          setSubject(r.subject);
          setText(r.text);
          setBy(r.generatedBy);
        },
      },
    );

  const mailto = `mailto:${guests.map(encodeURIComponent).join(',')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <div className="flex items-center gap-1">
          <DialogTitle>{t('meetings.message.title')}</DialogTitle>
          <AiInfo feature="meeting-message" />
        </div>
        <DialogDescription>{t('meetings.message.lede', { name: m.title })}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('meetings.message.kind')} htmlFor="msg-kind">
          <Dropdown
            width="full"
            label={t('meetings.message.kind')}
            value={kind}
            options={MEETING_MESSAGE_KINDS.map((k) => ({
              value: k,
              label: t(`meetings.message.kinds.${k}`),
            }))}
            onChange={(v) => setKind(v as Kind)}
          />
        </Field>
        {kind === 'late' ? (
          <Field label={t('meetings.message.minutes')} htmlFor="msg-min">
            <Dropdown
              width="full"
              label={t('meetings.message.minutes')}
              value={String(minutes)}
              options={LATE_MINUTES.map((n) => ({
                value: String(n),
                label: t('meetings.message.minutesValue', { count: n }),
              }))}
              onChange={(v) => setMinutes(Number(v))}
            />
          </Field>
        ) : null}
      </div>
      <Field label={t('meetings.message.extra')} htmlFor="msg-extra">
        <Input
          id="msg-extra"
          value={extra}
          maxLength={500}
          onChange={(e) => setExtra(e.target.value)}
          placeholder={t(
            kind === 'move' ? 'meetings.message.extraMove' : 'meetings.message.extraPlaceholder',
          )}
          autoComplete="off"
        />
      </Field>
      {text ? (
        <Field label={t('meetings.message.result')} htmlFor="msg-text">
          <Textarea id="msg-text" rows={5} value={text} onChange={(e) => setText(e.target.value)} />
          {by ? <GeneratedBy by={by} /> : null}
        </Field>
      ) : null}
      {write.error ? (
        <p role="alert" className="text-sm text-destructive">
          {describeError(write.error)}
        </p>
      ) : null}
      <DialogFooter className="flex-wrap gap-2">
        {text ? (
          <>
            {guests.length > 0 ? (
              <Button asChild variant="outline">
                <a href={mailto}>
                  <Mail className="size-4" aria-hidden />
                  {t('meetings.message.email', { count: guests.length })}
                </a>
              </Button>
            ) : null}
            <Button
              variant="outline"
              onClick={() =>
                void copyText(text).then(() => {
                  setCopied(true);
                  toastCopied();
                  setTimeout(() => setCopied(false), 1500);
                })
              }
            >
              {copied ? (
                <Check className="size-4" aria-hidden />
              ) : (
                <Copy className="size-4" aria-hidden />
              )}
              {copied ? t('meetings.message.copied') : t('meetings.message.copy')}
            </Button>
          </>
        ) : null}
        <Button onClick={run} disabled={write.isPending}>
          {write.isPending ? <Spinner className="size-4" /> : null}
          {write.isPending
            ? t('meetings.message.working')
            : text
              ? t('meetings.message.again')
              : t('meetings.message.write')}
        </Button>
      </DialogFooter>
    </div>
  );
}
