import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { wordsOf } from '@relay/shared';
import { cn } from '@/lib/utils';
import { commandListsOf, useClearVoiceClips, useVoice } from '@/lib/voiceApi';
import { RecordStep } from './RecordStep';

/**
 * Records the command words (the built-in ones and any the user typed in Settings) in the order the user picks: a
 * click on a word records it, and a finished word moves on to the next unfinished one. A word left out still works
 * through the speech model and can be recorded later. Clicking a word that is already recorded records it again: its
 * old takes are cleared on the first new take, and until then it counts as none.
 */
export function CommandsStep() {
  const { t } = useTranslation();
  const s = useVoice().data;
  const clear = useClearVoiceClips();
  const [selected, setSelected] = useState<string | null>(null);
  /** Recorded words picked to record again, whose old takes are not cleared yet. */
  const [redo, setRedo] = useState<ReadonlySet<string>>(new Set());
  if (!s) return null;
  const words = wordsOf(commandListsOf(s.settings));
  const target = s.clips.target.word;
  const done = (slug: string) => (redo.has(slug) ? 0 : (s.clips.words[slug] ?? 0));
  const picked = words.find((w) => w.slug === selected && done(w.slug) < target);
  const current = picked ?? words.find((w) => done(w.slug) < target);

  const pick = (slug: string) => {
    setSelected(slug);
    if ((s.clips.words[slug] ?? 0) >= target) setRedo((r) => new Set(r).add(slug));
  };
  const clearOld = (slug: string) => async () => {
    await clear.mutateAsync(`cmd_${slug}`);
    setRedo((r) => {
      const next = new Set(r);
      next.delete(slug);
      return next;
    });
  };

  return (
    <div className="grid gap-3">
      <p className="text-sm font-medium">{t('voice.wizard.commandsTitle')}</p>
      <p className="text-sm text-muted-foreground">{t('voice.wizard.commandsBody')}</p>
      <ul className="grid max-h-48 gap-0.5 overflow-y-auto text-sm tabular-nums">
        {words.map((w) => (
          <li key={w.slug}>
            <button
              type="button"
              aria-pressed={w.slug === current?.slug}
              aria-label={t('voice.wizard.commandPick', { word: w.word })}
              className={cn(
                'w-full rounded-control px-2 py-1 text-left hover:bg-muted',
                w.slug === current?.slug ? 'bg-muted font-medium' : 'text-muted-foreground',
              )}
              onClick={() => pick(w.slug)}
            >
              {t('voice.wizard.commandCount', {
                word: w.word,
                done: Math.min(done(w.slug), target),
                count: target,
              })}
            </button>
          </li>
        ))}
      </ul>
      {current ? (
        <RecordStep
          key={`${current.slug}:${redo.has(current.slug)}`}
          kind={`cmd_${current.slug}`}
          title={t('voice.wizard.commandSay', { word: current.word })}
          body={t(`voice.wizard.commandHint.${current.action}`)}
          prompt={t('voice.wizard.commandTake', {
            n: done(current.slug) + 1,
            count: target,
            word: current.word,
          })}
          done={done(current.slug)}
          target={target}
          {...(redo.has(current.slug) ? { beforeFirst: clearOld(current.slug) } : {})}
        />
      ) : (
        <p className="text-sm text-muted-foreground">{t('voice.wizard.commandsAllDone')}</p>
      )}
    </div>
  );
}
