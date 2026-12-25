import { Check, Copy } from 'lucide-react';
import { createContext, useContext, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  type AskRound,
  formatAskRound,
  formatAskRounds,
  showsRecommended,
  splitAnswer,
} from '@relay/shared';
import { toastCopied } from '@/components/toast';
import { Button } from '@/components/ui/button';
import type { DocAsk, DocItem } from '@/lib/conversation';
import { cn } from '@/lib/utils';

/**
 * An answered question card, with every option it offered: numbered, the picked ones marked, the user's own text below.
 * "Copy this round" / "Copy all rounds" give the same as plain text, to paste to any agent by hand (after a failed
 * handoff or a stopped run), so an answer like "option 2 and 3" still says what those were.
 */

/** Reads the conversation's items when a Copy all is clicked (a getter, so answered cards don't re-render per event). */
export const AskRoundsSource = createContext<(() => readonly DocItem[]) | null>(null);

/** The answered question rounds among a conversation's items, oldest first. */
export function answeredRounds(items: readonly DocItem[]): AskRound[] {
  return items.flatMap((it) =>
    it.kind === 'ask' &&
    it.ask.ask === 'question' &&
    it.ask.outcome === 'answered' &&
    it.ask.answers
      ? [{ questions: it.ask.questions, answers: it.ask.answers }]
      : [],
  );
}

function CopyButton({ label, text }: { label: string; text: () => string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(text()).then(() => {
      setCopied(true);
      toastCopied();
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <Button type="button" size="sm" variant="ghost" onClick={copy}>
      {copied ? (
        <Check className="size-3.5" aria-hidden />
      ) : (
        <Copy className="size-3.5" aria-hidden />
      )}
      {copied ? t('cockpit.ask.copied') : label}
    </Button>
  );
}

export function AnsweredList({ ask }: { ask: DocAsk }) {
  const { t } = useTranslation();
  const source = useContext(AskRoundsSource);
  const answers = ask.answers ?? {};
  const known = new Set(ask.questions.map((q) => q.question));
  // Answers to questions the card no longer lists (older events): shown as before.
  const loose = Object.entries(answers).filter(([q]) => !known.has(q));
  if (ask.questions.length === 0 && loose.length === 0) return null;
  const round: AskRound = { questions: ask.questions, answers };
  return (
    <div className="grid gap-2">
      <dl className="grid gap-3 text-sm" aria-label={t('cockpit.ask.answeredList')}>
        {ask.questions.map((q) => {
          const { chosen, own } = splitAnswer(q, answers[q.question]);
          return (
            <div key={q.question} className="grid gap-1">
              <dt className="text-muted-foreground">{q.question}</dt>
              <dd className="ps-3">
                <ol className="grid gap-0.5">
                  {q.options.map((o, i) => {
                    const on = chosen.includes(i);
                    return (
                      <li
                        key={o.label}
                        className={cn(
                          'flex gap-2',
                          on ? 'text-foreground' : 'text-muted-foreground/80',
                        )}
                      >
                        <span className="w-5 shrink-0 text-end tabular-nums">{i + 1}.</span>
                        <span className="min-w-0 [overflow-wrap:anywhere]">
                          <span className={cn(on && 'font-medium')}>
                            {on && (
                              <Check className="me-1 inline size-3.5 text-emphasis" aria-hidden />
                            )}
                            {o.label}
                          </span>
                          {showsRecommended(o) && (
                            <span className="ms-1.5 text-xs text-muted-foreground">
                              {t('cockpit.ask.recommendedTag')}
                            </span>
                          )}
                          {on && <span className="sr-only"> {t('cockpit.ask.chosen')}</span>}
                          {o.description && (
                            <span className="block text-xs text-muted-foreground">
                              {o.description}
                            </span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ol>
                {(own || chosen.length === 0) && (
                  <p className="mt-1 whitespace-pre-wrap">
                    <span className="text-muted-foreground">{t('cockpit.ask.yourAnswer')} </span>→{' '}
                    {own || '—'}
                  </p>
                )}
              </dd>
            </div>
          );
        })}
        {loose.map(([q, a]) => (
          <div key={q} className="grid gap-0.5">
            <dt className="text-muted-foreground">{q}</dt>
            <dd className="whitespace-pre-wrap ps-3">→ {a || '—'}</dd>
          </div>
        ))}
      </dl>
      {ask.questions.length > 0 && (
        <div className="flex flex-wrap gap-1">
          <CopyButton label={t('cockpit.ask.copyRound')} text={() => formatAskRound(round)} />
          {source && (
            <CopyButton
              label={t('cockpit.ask.copyAllRounds')}
              text={() => formatAskRounds(answeredRounds(source()))}
            />
          )}
        </div>
      )}
    </div>
  );
}
