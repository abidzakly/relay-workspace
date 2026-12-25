import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { ApiError, describeError } from '@/lib/api';
import { useAddVoiceClip, type ClipKind } from '@/lib/voiceApi';
import { recordUtterance, toPcm16Base64 } from '../recorder';
import { speakerEmbedding } from '../speakerId';
import { clipProblem, type ClipProblem } from './quality';

const SHORT = { maxMs: 3000, silenceMs: 700 } as const;
const takeOf = (kind: ClipKind): { maxMs: number; silenceMs: number } =>
  kind === 'voice' ? { maxMs: 12_000, silenceMs: 1200 } : SHORT;

/**
 * Records takes one by one. Each take is checked (loudness, clipping, length; the server also refuses a name take
 * unlike the others) and saved with its speaker-model embedding for the voice lock. `prompt` says what to do for the
 * next take; `beforeFirst` runs once before the first take is saved (clearing the part being re-recorded).
 */
export function RecordStep({
  kind,
  title,
  body,
  prompt,
  done,
  target,
  beforeFirst,
}: {
  kind: ClipKind;
  title: string;
  body: string;
  prompt: React.ReactNode;
  done: number;
  target: number;
  beforeFirst?: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const add = useAddVoiceClip();
  const [recording, setRecording] = useState(false);
  const [problem, setProblem] = useState<ClipProblem | 'outlier' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);

  const record = async () => {
    setProblem(null);
    setError(null);
    setRecording(true);
    try {
      const pcm = await recordUtterance({ ...takeOf(kind), waitMs: 6000 });
      const bad = clipProblem(pcm, kind);
      if (bad) return setProblem(bad);
      const embedding = await speakerEmbedding(pcm);
      if (!started) {
        await beforeFirst?.();
        setStarted(true);
      }
      await add.mutateAsync({
        kind,
        pcm: toPcm16Base64(pcm),
        ...(embedding ? { embedding } : {}),
      });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'clip_outlier') setProblem('outlier');
      else if (e instanceof DOMException) setError(t('voice.wizard.micDenied'));
      else setError(describeError(e));
    } finally {
      setRecording(false);
    }
  };

  const shown = done;
  return (
    <div className="grid gap-3">
      <p className="text-sm font-medium">{title}</p>
      <p className="text-sm text-muted-foreground">{body}</p>
      {shown < target && (
        <div className="rounded-control border border-hairline px-3 py-2 text-sm">{prompt}</div>
      )}
      <p className="text-sm tabular-nums">
        {t('voice.wizard.recorded', { done: Math.min(shown, target), count: target })}
      </p>
      <Button onClick={() => void record()} disabled={recording || shown >= target}>
        {recording ? t('voice.wizard.recording') : t('voice.wizard.record')}
      </Button>
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {t(`voice.wizard.problem.${problem}`)}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
