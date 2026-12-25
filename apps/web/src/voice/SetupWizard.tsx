import { useState } from 'react';
import { useTranslation } from 'react-i18next';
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
import { describeError } from '@/lib/api';
import { wordsOf } from '@relay/shared';
import {
  commandListsOf,
  useClearVoiceClips,
  useSaveVoiceSettings,
  useTrainVoice,
  useVoice,
} from '@/lib/voiceApi';
import { CommandsStep } from './wizard/CommandsStep';
import { ModelsStep } from './wizard/ModelsStep';
import { RecordStep } from './wizard/RecordStep';
import { TestStep } from './wizard/TestStep';

/** What the wizard runs: the whole setup, or one part of it again from Settings. */
export type SetupPart = 'all' | 'name' | 'voice' | 'commands' | 'test';
type Step = 'phrase' | 'models' | 'name' | 'voice' | 'commands' | 'train' | 'test';

/** The current setup's version (see `setupVersion` on the server). */
export const SETUP_VERSION = 2;
const HOW = ['normal', 'soft', 'fast', 'far', 'question'] as const;
const SENTENCES = ['s1', 's2', 's3', 's4', 's5'] as const;

function stepsOf(part: SetupPart, speakerPresent: boolean): Step[] {
  if (part === 'all') return ['phrase', 'models', 'name', 'voice', 'commands', 'train', 'test'];
  if (part === 'test') return ['test'];
  // The command words need no voice lock model, and the reliability test is about the name.
  if (part === 'commands') return ['commands', 'train'];
  // Re-recording needs the voice lock model too (an older setup may not have it yet).
  return [...(speakerPresent ? [] : (['models'] as const)), part, 'train', 'test'];
}

/**
 * Turning the assistant on: phrase, models, ten takes of the name, five read sentences, the stop and resume words,
 * learning, then the reliability test that tunes it. From Settings, one part runs on its own.
 */
export function SetupWizard({
  open,
  onOpenChange,
  part = 'all',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  part?: SetupPart;
}) {
  const { t } = useTranslation();
  const q = useVoice();
  const save = useSaveVoiceSettings();
  const clear = useClearVoiceClips();
  const train = useTrainVoice();
  const [index, setIndex] = useState(0);
  const [phrase, setPhrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [trained, setTrained] = useState(false);
  const [testOk, setTestOk] = useState(false);
  /** Re-recording one part: its old takes are cleared on the first new take, and until then count as none. */
  const [redone, setRedone] = useState(false);
  const s = q.data;
  const steps = stepsOf(part, !!s?.speaker.present);
  const step = steps[Math.min(index, steps.length - 1)]!;
  const last = index >= steps.length - 1;
  const phraseValue = (phrase || s?.settings.wakePhrase || 'Jarvis').trim();
  const target = s?.clips.target ?? { wake: 10, voice: 5, word: 6 };
  const model = s?.models.find((m) => m.present) ?? s?.models[0];
  const stale = part !== 'all' && !redone;
  const wakeDone = part === 'name' && stale ? 0 : (s?.clips.wake ?? 0);
  const voiceDone = part === 'voice' && stale ? 0 : (s?.clips.voice ?? 0);
  const restart = (kind: 'wake' | 'voice') => async () => {
    await clear.mutateAsync(kind);
    setRedone(true);
  };

  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      setIndex(0);
      setTrained(false);
      setTestOk(false);
      setRedone(false);
      setError(null);
    }
  };

  const next = async () => {
    setError(null);
    try {
      if (step === 'phrase') {
        await clear.mutateAsync(undefined);
        await save.mutateAsync({ wakePhrase: phraseValue });
      }
      if (last) {
        if (part === 'all') await save.mutateAsync({ enabled: true, setupVersion: SETUP_VERSION });
        close(false);
        return;
      }
      setIndex(index + 1);
    } catch (e) {
      setError(describeError(e));
    }
  };

  const learn = async () => {
    setError(null);
    try {
      await train.mutateAsync();
      setTrained(true);
    } catch (e) {
      setError(describeError(e));
    }
  };

  const blocked =
    (step === 'models' && (!model?.present || !s?.speaker.present)) ||
    (step === 'name' && wakeDone < target.wake) ||
    (step === 'voice' && voiceDone < target.voice) ||
    // One recorded word is enough to go on; the rest work through the speech model and can be recorded later.
    (step === 'commands' &&
      !(s ? wordsOf(commandListsOf(s.settings)) : []).some(
        (w) => (s?.clips.words[w.slug] ?? 0) >= target.word,
      )) ||
    (step === 'train' && !trained) ||
    (step === 'test' && !testOk);

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {part === 'all' ? t('voice.wizard.title') : t(`voice.wizard.titlePart.${part}`)}
          </DialogTitle>
          <DialogDescription>
            {t('voice.wizard.step', { n: index + 1, total: steps.length })}
          </DialogDescription>
        </DialogHeader>
        {step === 'phrase' && (
          <div className="grid gap-2">
            <p className="text-sm font-medium">{t('voice.wizard.phraseTitle')}</p>
            <p className="text-sm text-muted-foreground">{t('voice.wizard.phraseBody')}</p>
            <Input
              aria-label={t('voice.wakePhrase')}
              value={phrase || s?.settings.wakePhrase || ''}
              maxLength={40}
              onChange={(e) => setPhrase(e.target.value)}
            />
          </div>
        )}
        {step === 'models' && <ModelsStep onBackground={() => close(false)} />}
        {step === 'name' && (
          <RecordStep
            kind="wake"
            title={t('voice.wizard.recordTitle')}
            body={t('voice.wizard.recordBody', { phrase: phraseValue, count: target.wake })}
            prompt={t('voice.wizard.recordHow', {
              n: wakeDone + 1,
              how: t(`voice.wizard.how.${HOW[wakeDone % HOW.length]!}`),
              phrase: phraseValue,
            })}
            done={wakeDone}
            target={target.wake}
            {...(part === 'name' ? { beforeFirst: restart('wake') } : {})}
          />
        )}
        {step === 'voice' && (
          <RecordStep
            kind="voice"
            title={t('voice.wizard.sentenceTitle')}
            body={t('voice.wizard.sentenceBody')}
            prompt={
              <span className="font-medium">
                {t(`voice.wizard.sentence.${SENTENCES[voiceDone % SENTENCES.length]!}`)}
              </span>
            }
            done={voiceDone}
            target={target.voice}
            {...(part === 'voice' ? { beforeFirst: restart('voice') } : {})}
          />
        )}
        {step === 'commands' && <CommandsStep />}
        {step === 'train' && (
          <div className="grid gap-3">
            <p className="text-sm font-medium">{t('voice.wizard.trainTitle')}</p>
            <p className="text-sm text-muted-foreground">
              {trained
                ? t('voice.wizard.done', { phrase: phraseValue })
                : t('voice.wizard.trainBody')}
            </p>
            {!trained && (
              <Button onClick={() => void learn()} disabled={train.isPending}>
                {train.isPending ? t('voice.wizard.training') : t('voice.wizard.train')}
              </Button>
            )}
          </div>
        )}
        {step === 'test' && <TestStep phrase={phraseValue} onResult={setTestOk} />}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          {index > 0 && (
            <Button variant="ghost" onClick={() => setIndex(index - 1)}>
              {t('voice.wizard.back')}
            </Button>
          )}
          <Button onClick={() => void next()} disabled={blocked}>
            {last ? t('voice.wizard.finish') : t('voice.wizard.next')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
