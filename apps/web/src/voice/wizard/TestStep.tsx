import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/api';
import { calibrateVoice, detectWake } from '@/lib/voiceApi';
import { recordUtterance, toPcm16Base64 } from '../recorder';
import { speakerEmbedding } from '../speakerId';
import { calibrationOf, passed, TEST_PASS, TEST_TRIES, windows, type TryResult } from './quality';

const MISS_KEYS = ['m1', 'm2', 'm3'] as const;

type Stage = { kind: 'idle' } | { kind: 'try'; n: number } | { kind: 'miss'; n: number };

/**
 * The consistency test: the name {TEST_TRIES} times (each through the real wake check, voice lock included), then
 * sentences without it, cut the way the listener cuts speech. Passing needs {TEST_PASS} names and no false wake. The
 * numbers then tune the sound gate and the voice lock on the server, so a retest runs with the tuned values.
 */
export function TestStep({
  phrase,
  onResult,
}: {
  phrase: string;
  onResult: (ok: boolean) => void;
}) {
  const { t } = useTranslation();
  const [stage, setStage] = useState<Stage>({ kind: 'idle' });
  const [tries, setTries] = useState<TryResult[]>([]);
  const [falseWakes, setFalseWakes] = useState<string[]>([]);
  const [finished, setFinished] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setError(null);
    setFinished(false);
    setTries([]);
    setFalseWakes([]);
    onResult(false);
    const got: TryResult[] = [];
    const missDistances: (number | null)[] = [];
    const wrong: string[] = [];
    try {
      for (let n = 1; n <= TEST_TRIES; n++) {
        setStage({ kind: 'try', n });
        const pcm = await recordUtterance({ maxMs: 3000, silenceMs: 700, waitMs: 6000 });
        const r = await detectWake(toPcm16Base64(pcm), false, await speakerEmbedding(pcm));
        got.push({
          wake: r.wake,
          named: r.wake || r.reason === 'not_you',
          distance: r.distance,
          score: r.score,
          ...(r.heard ? { heard: r.heard } : {}),
        });
        setTries([...got]);
      }
      for (let n = 1; n <= MISS_KEYS.length; n++) {
        setStage({ kind: 'miss', n });
        const pcm = await recordUtterance({ maxMs: 12_000, silenceMs: 1200, waitMs: 6000 });
        for (const w of windows(pcm)) {
          const r = await detectWake(toPcm16Base64(w));
          missDistances.push(r.distance);
          if (r.wake) wrong.push(r.heard ?? '…');
        }
        setFalseWakes([...wrong]);
      }
      await calibrateVoice(calibrationOf(got, missDistances));
      setFinished(true);
      onResult(passed(got, wrong.length));
    } catch (e) {
      setError(describeError(e));
    } finally {
      setStage({ kind: 'idle' });
    }
  };

  const hits = tries.filter((x) => x.wake).length;
  const ok = finished && passed(tries, falseWakes.length);
  const last = tries[tries.length - 1];
  return (
    <div className="grid gap-3">
      <p className="text-sm font-medium">{t('voice.wizard.testTitle')}</p>
      <p className="text-sm text-muted-foreground">
        {t('voice.wizard.testBody', {
          phrase,
          count: TEST_TRIES,
          misses: MISS_KEYS.length,
          pass: TEST_PASS,
        })}
      </p>
      {stage.kind === 'try' && (
        <div className="rounded-control border border-hairline px-3 py-2 text-sm">
          {t('voice.wizard.testTry', { n: stage.n, count: TEST_TRIES, phrase })}
        </div>
      )}
      {stage.kind === 'miss' && (
        <div className="grid gap-1 rounded-control border border-hairline px-3 py-2 text-sm">
          <span>{t('voice.wizard.testMiss', { n: stage.n, count: MISS_KEYS.length })}</span>
          <span className="font-medium">
            {t(`voice.wizard.missSentence.${MISS_KEYS[stage.n - 1]!}`)}
          </span>
        </div>
      )}
      {tries.length > 0 && (
        <div
          className="flex gap-1.5"
          aria-label={t('voice.wizard.testResult', {
            hits,
            count: TEST_TRIES,
            misses: falseWakes.length,
          })}
        >
          {tries.map((x, i) => (
            <span
              key={i}
              className={`h-2.5 w-2.5 rounded-full ${x.wake ? 'bg-emerald-500' : 'bg-destructive'}`}
            />
          ))}
        </div>
      )}
      {last && stage.kind === 'try' && (
        <p role="status" className="text-xs text-muted-foreground tabular-nums">
          {last.wake
            ? t('voice.wizard.testHeard', { phrase })
            : last.named
              ? t('voice.wizard.testNotYou')
              : t('voice.wizard.testNotHeard', { heard: last.heard || '…', phrase })}
          {last.distance !== null &&
            ` · ${t('voice.wizard.testDistance', { d: last.distance.toFixed(2) })}`}
        </p>
      )}
      {finished && (
        <p role="status" className={`text-sm ${ok ? '' : 'text-destructive'}`}>
          {t('voice.wizard.testResult', {
            hits,
            count: TEST_TRIES,
            misses: falseWakes.length,
          })}
          {' · '}
          {ok ? t('voice.wizard.testPass') : t('voice.wizard.testFail')}
        </p>
      )}
      {falseWakes.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t('voice.wizard.testFalseWake', { heard: falseWakes.join(' · ') })}
        </p>
      )}
      <Button onClick={() => void run()} disabled={stage.kind !== 'idle'}>
        {stage.kind !== 'idle'
          ? t('voice.wizard.recording')
          : tries.length > 0
            ? t('voice.wizard.testAgain')
            : t('voice.wizard.testStart')}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
