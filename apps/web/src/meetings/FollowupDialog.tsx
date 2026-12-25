import { Bot, Check, ClipboardList, Copy, Mail } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import type { Meeting, MeetingFollowup } from '@relay/shared';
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
import { Textarea } from '@/components/ui/textarea';
import { describeError } from '@/lib/api';
import { useMakeFollowup, useMeetingFollowup } from '@/lib/calendarApi';
import { stashPendingDraft } from '@/lib/pendingDraft';
import { MeetingAiProgress, useMeetingAiProgress } from './AiProgress';
import { useAiOn } from './BriefDialog';
import { copyText } from './meetStore';
import { TranscriptButton, isMeetLink } from './TranscriptButton';
import { GeneratedBy } from '@/components/GeneratedBy';

type FollowMeeting = Pick<Meeting, 'id' | 'title' | 'start' | 'end' | 'guests' | 'joinUrl'>;

/** "Follow up" on a meeting that has started: notes → summary, decisions, actions, e-mail. Hidden without AI. */
export function FollowupAction({ m }: { m: FollowMeeting }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!useAiOn()) return null;
  return (
    <>
      <Button
        size="icon"
        variant="ghost"
        aria-label={t('meetings.followup.open', { name: m.title })}
        title={t('meetings.followup.open', { name: m.title })}
        onClick={() => setOpen(true)}
      >
        <ClipboardList className="size-4" aria-hidden />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          {open ? <FollowupBody m={m} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The whole follow-up as plain text, for a chat or a doc. */
function asText(
  f: MeetingFollowup,
  l: { decisions: string; actions: string; due: (date: string) => string },
): string {
  const lines = [f.title, '', f.summary];
  if (f.decisions.length > 0)
    lines.push('', `${l.decisions}:`, ...f.decisions.map((d) => `- ${d}`));
  if (f.actions.length > 0) {
    lines.push(
      '',
      `${l.actions}:`,
      ...f.actions.map(
        (a) => `- ${a.text}${a.owner ? ` (${a.owner})` : ''}${a.due ? ` · ${l.due(a.due)}` : ''}`,
      ),
    );
  }
  return lines.join('\n');
}

function CopyMark({ done }: { done: boolean }) {
  return done ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />;
}

function FollowupBody({ m }: { m: FollowMeeting }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const kept = useMeetingFollowup(m.id, true);
  const make = useMakeFollowup();
  const [notes, setNotes] = useState('');
  const [email, setEmail] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const result = make.data ?? kept.data?.followup ?? null;
  const [progressId, setProgressId] = useState<string | null>(null);
  const steps = useMeetingAiProgress(progressId);
  const guests = m.guests.map((g) => g.email);

  // Start from the notes and e-mail of the last follow-up, when there is one.
  useEffect(() => {
    const f = kept.data?.followup;
    if (!f) return;
    setNotes((n) => n || f.notes);
    setEmail((e) => e || f.email);
  }, [kept.data]);

  const run = () => {
    const pid = crypto.randomUUID();
    setProgressId(pid);
    make.mutate(
      {
        id: m.id,
        title: m.title,
        start: m.start,
        end: m.end,
        guests,
        notes: notes.trim(),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        progressId: pid,
      },
      { onSuccess: (f) => setEmail(f.email) },
    );
  };

  const copy = (key: string, text: string) =>
    void copyText(text).then(() => {
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500);
    });

  const mailto = result
    ? `mailto:${guests.map(encodeURIComponent).join(',')}?subject=${encodeURIComponent(result.subject)}&body=${encodeURIComponent(email)}`
    : '';

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{t('meetings.followup.title')}</DialogTitle>
        <DialogDescription>{t('meetings.followup.lede', { name: m.title })}</DialogDescription>
      </DialogHeader>

      <Field label={t('meetings.followup.notes')} htmlFor="fu-notes">
        <Textarea
          id="fu-notes"
          rows={6}
          value={notes}
          maxLength={20_000}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={t('meetings.followup.notesPlaceholder')}
        />
      </Field>
      {isMeetLink(m.joinUrl) && m.end <= Date.now() ? (
        <TranscriptButton
          id={m.id}
          // Kept below anything typed already: the transcript adds to your notes, it does not replace them.
          onText={(text) =>
            setNotes((n) => (n.trim() ? `${n.trim()}\n\n${text}` : text).slice(0, 20_000))
          }
        />
      ) : null}

      <MeetingAiProgress steps={steps} running={make.isPending} />

      {make.error ? (
        <p role="alert" className="text-sm text-destructive">
          {describeError(make.error)}
        </p>
      ) : null}

      <div className="flex justify-end">
        <Button
          onClick={run}
          disabled={make.isPending || notes.trim() === ''}
          variant={result ? 'outline' : 'default'}
        >
          {make.isPending ? <Spinner className="size-4" /> : null}
          {make.isPending
            ? t('meetings.followup.working')
            : result
              ? t('meetings.followup.again')
              : t('meetings.followup.make')}
        </Button>
      </div>

      {result ? (
        <div className="grid gap-4 border-t border-hairline pt-4">
          <section className="grid gap-1">
            <h3 className="text-sm font-semibold">{t('meetings.followup.summary')}</h3>
            <p className="text-sm">{result.summary}</p>
          </section>

          {result.decisions.length > 0 ? (
            <section className="grid gap-1">
              <h3 className="text-sm font-semibold">{t('meetings.followup.decisions')}</h3>
              <ul className="grid list-disc gap-1 pl-5 text-sm">
                {result.decisions.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="grid gap-2">
            <h3 className="text-sm font-semibold">{t('meetings.followup.actions')}</h3>
            {result.actions.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('meetings.followup.noActions')}</p>
            ) : (
              <ul className="grid gap-2">
                {result.actions.map((a, i) => (
                  <li
                    key={i}
                    className="flex items-start gap-2 rounded-lg border border-hairline px-3 py-2"
                  >
                    <div className="grid min-w-0 flex-1 gap-0.5">
                      <span className="text-sm">{a.text}</span>
                      {a.owner || a.due ? (
                        <span className="text-xs text-muted-foreground">
                          {[
                            a.owner ? t('meetings.followup.owner', { name: a.owner }) : null,
                            a.due ? t('meetings.followup.due', { date: a.due }) : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      ) : null}
                    </div>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={t('meetings.followup.copy')}
                      title={t('meetings.followup.copy')}
                      onClick={() => copy(`a${i}`, a.text)}
                    >
                      <CopyMark done={copied === `a${i}`} />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={t('meetings.followup.toCockpit')}
                      title={t('meetings.followup.toCockpitHint')}
                      onClick={() => {
                        stashPendingDraft(
                          t('meetings.followup.cockpitDraft', { name: m.title, task: a.text }),
                        );
                        void navigate('/cockpit');
                      }}
                    >
                      <Bot className="size-4" aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <Field label={t('meetings.followup.email')} htmlFor="fu-email">
            <Textarea
              id="fu-email"
              rows={8}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <div className="grid gap-0.5">
            {result.generatedBy ? (
              <GeneratedBy
                by={{ ...result.generatedBy, at: result.generatedBy.at ?? result.madeAt }}
              />
            ) : null}
            <p className="text-xs text-muted-foreground">{t('meetings.followup.kept')}</p>
          </div>
        </div>
      ) : null}

      {result ? (
        <DialogFooter className="flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() =>
              copy(
                'all',
                asText(result, {
                  decisions: t('meetings.followup.decisions'),
                  actions: t('meetings.followup.actions'),
                  due: (date) => t('meetings.followup.due', { date }),
                }),
              )
            }
          >
            <CopyMark done={copied === 'all'} />
            {copied === 'all' ? t('meetings.followup.copied') : t('meetings.followup.copyAll')}
          </Button>
          <Button variant="outline" onClick={() => copy('mail', email)}>
            <CopyMark done={copied === 'mail'} />
            {copied === 'mail' ? t('meetings.followup.copied') : t('meetings.followup.copy')}
          </Button>
          {guests.length > 0 ? (
            <Button asChild>
              <a href={mailto}>
                <Mail className="size-4" aria-hidden />
                {t('meetings.followup.mail', { count: guests.length })}
              </a>
            </Button>
          ) : null}
        </DialogFooter>
      ) : null}
    </div>
  );
}
