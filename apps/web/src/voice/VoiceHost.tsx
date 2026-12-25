import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { i18n } from '@/i18n';
import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { bindingNow, matchesCombo } from '@/lib/keybindings';
import { useShowcaseStore } from '@/components/ShowcaseDialog';
import { useSettings } from '@/lib/settingsApi';
import { useShowcaseSeen } from '@/lib/showcaseApi';
import { commandListsOf, useSaveVoiceSettings, useVoice } from '@/lib/voiceApi';
import { JarvisIsland } from './JarvisIsland';
import { SetupWizard } from './SetupWizard';
import { VoiceAura } from './VoiceAura';
import { useVoiceState } from './voiceState';
import { neuralCanHear } from './neuralWake';
import { useWakeListener } from './useWakeListener';
import type { FillerKey } from './fillerLines';
import {
  BARGE_KEYS,
  pickLine,
  WAKE_KEYS,
  type BargeKey,
  type WakeKey,
  type WakeLineKind,
} from './wakeLines';
import { preloadLines } from './speaker';
import { useSetLang } from '@/i18n/useSetLang';
import { useVoiceRun } from '@/cockpit/voiceRun';
import { emitTour } from '@/tour/tourBus';
import { getEventStream } from '@/lib/sse';
import { reportLine as lineOfReports, type ReportT } from './reportLines';
import { useReportQueue, type Report } from './reportQueue';

/** Whole seconds until `until` (ms since epoch), ticking each second; 0 when there is none. */
function useSecondsLeft(until: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until === null) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [until]);
  return until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000));
}

/**
 * The voice assistant's place in the layout: the Dynamic Island at the top center, the first-launch suggestion,
 * the mute hotkey and the browser's wake listener (only while the feature is on and set up).
 */
export function VoiceHost() {
  const {
    t,
    i18n: { language: uiLanguage },
  } = useTranslation();
  const q = useVoice();
  const save = useSaveVoiceSettings();
  const {
    phase,
    note,
    hint,
    muted,
    setMuted,
    wizardOpen: wizard,
    setWizardOpen: setWizard,
    turns,
    view,
    setView,
    pausedUntil,
    pauseControls,
  } = useVoiceState();
  const pausedLeft = useSecondsLeft(pausedUntil);
  const islandRef = useRef<HTMLElement>(null);
  // The first-start question and the feature tour are modal: the suggestion waits until both are out of the way.
  const settings = useSettings().data;
  const tourSeen = useShowcaseSeen().data?.seen;
  const tourManual = useShowcaseStore((st) => st.open);
  const firstRunDialog =
    settings === undefined ||
    settings.profile.releasesMobileApp === null ||
    tourSeen !== true ||
    tourManual;
  const s = q.data?.settings;
  const on = !!s?.enabled && !!s.setupDone;

  // The fast wake word only when it is on, its models are here and the phrase is one it was trained on.
  const neural = !!s?.neuralWake && !!q.data?.neural.present && neuralCanHear(s.wakePhrase);
  const navigate = useNavigate();
  const setLang = useSetLang();
  const openUrl = useCallback(
    (url: string) => void window.open(url, '_blank', 'noopener,noreferrer'),
    [],
  );
  const runAction = useCallback(
    (sessionId: string, command: string) => useVoiceRun.getState().push(sessionId, command),
    [],
  );
  const go = useCallback((path: string) => void navigate(path), [navigate]);
  // Said in the language the user spoke, whatever the app's language is.
  const openingLine = useCallback((pageKey: string, lang: 'id' | 'en') => {
    const tl = i18n.getFixedT(lang);
    return tl('voice.opening', { page: tl(`nav.${pageKey}` as 'nav.overview') });
  }, []);
  const fillerLine = useCallback((key: FillerKey, lang: 'id' | 'en') => {
    return i18n.getFixedT(lang)(`voice.filler.${key}`);
  }, []);
  const noteSavedTitle = useCallback(() => i18n.t('voice.notes.saved'), []);
  // Background reports: every tab keeps them, the speaker tab says them (`reportQueue.ts`). In the app's language:
  // there is no speech yet to tell which one the user speaks.
  const reports = on && s?.reports !== false;
  useEffect(() => {
    if (!reports) return;
    return getEventStream().subscribe((ev) => {
      if (ev.type === 'jarvis.report') useReportQueue.getState().push(ev);
    });
  }, [reports]);
  const reportLine = useCallback(
    (items: readonly Report[]) =>
      lineOfReports(
        items,
        i18n.getFixedT(i18n.language.startsWith('id') ? 'id' : 'en') as unknown as ReportT,
      ),
    [],
  );
  // The reply to the wake phrase: in the app's language (there is no speech yet to tell which one the user speaks).
  const uiLang: 'id' | 'en' = uiLanguage.startsWith('id') ? 'id' : 'en';
  const lastWake = useRef<WakeKey | null>(null);
  const lastBarge = useRef<BargeKey | null>(null);
  const wakeLine = useCallback(
    (kind: WakeLineKind) => {
      const tl = i18n.getFixedT(uiLang);
      if (kind === 'wake') {
        lastWake.current = pickLine(WAKE_KEYS, lastWake.current);
        return { text: tl(`voice.wake.${lastWake.current}`), lang: uiLang };
      }
      lastBarge.current = pickLine(BARGE_KEYS, lastBarge.current);
      return { text: tl(`voice.wakeBarge.${lastBarge.current}`), lang: uiLang };
    },
    [uiLang],
  );
  const wakeReply = on && s?.wakeReply !== false;
  const voiceKey = `${uiLang}|${s?.voiceEnglish ?? ''}|${s?.voiceIndonesian ?? ''}`;
  // Voice every wake line now, so the reply plays the moment the name is heard.
  useEffect(() => {
    if (!wakeReply) return;
    const tl = i18n.getFixedT(uiLang);
    void preloadLines(
      [
        ...WAKE_KEYS.map((k) => tl(`voice.wake.${k}`)),
        ...BARGE_KEYS.map((k) => tl(`voice.wakeBarge.${k}`)),
      ].map((text) => ({ text, lang: uiLang })),
      voiceKey,
    );
  }, [wakeReply, uiLang, voiceKey]);
  useWakeListener(on, {
    followUpSeconds: s?.followUpSeconds ?? 8,
    ...(s ? { wakePhrase: s.wakePhrase } : {}),
    neural,
    neuralLock: !!s?.voiceLock && !!q.data?.trained.neural && !!q.data?.speaker.present,
    commandsStamp: q.data?.commandsStamp ?? 0,
    ...(s ? { commandLists: commandListsOf(s) } : {}),
    navigate: go,
    setLang,
    openUrl,
    runAction,
    openingLine,
    ...(s?.talkWhileThinking !== false ? { fillerLine } : {}),
    ...(wakeReply ? { wakeLine } : {}),
    noteSavedTitle,
    ...(reports ? { reportLine } : {}),
  });

  useEffect(() => {
    if (!on) return;
    const h = (e: KeyboardEvent) => {
      if (!matchesCombo(e, bindingNow('toggleVoiceMute'))) return;
      e.preventDefault();
      setMuted(!useVoiceState.getState().muted);
      emitTour('voice.mute');
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [on, setMuted]);

  // Esc (unless a dialog is open: Esc is that dialog's) and a click elsewhere fold the conversation back.
  const showCard = on && view !== 'pill' && turns.length > 0;
  useEffect(() => {
    if (!showCard) return;
    const collapse = () => setView('pill');
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('[role="dialog"]')) return;
      collapse();
    };
    const away = (e: PointerEvent) => {
      if (!islandRef.current?.contains(e.target as Node)) collapse();
    };
    window.addEventListener('keydown', key);
    document.addEventListener('pointerdown', away);
    return () => {
      window.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', away);
    };
  }, [showCard, setView]);
  // A peek folds back by itself once the conversation is over; the whole conversation stays until you fold it.
  useEffect(() => {
    if (phase !== 'idle' || view !== 'peek') return;
    const id = window.setTimeout(() => setView('pill'), 2000);
    return () => window.clearTimeout(id);
  }, [phase, view, setView]);

  if (!s) return null;
  const suggest = !s.enabled && !s.setupDone && !s.suggestionDismissed && !firstRunDialog;
  // A voice failure comes right after a reply, usually during the follow-up window: show it there too.
  const voiceHint = phase === 'idle' || phase === 'listening';
  const label =
    voiceHint && hint?.kind === 'playBlocked'
      ? t('voice.island.playBlocked')
      : voiceHint && hint?.kind === 'problem'
        ? t('voice.island.problem', { message: hint.message })
        : phase === 'idle' && hint?.kind === 'notYou'
          ? t('voice.island.notYou')
          : phase === 'idle' && hint?.kind === 'notName'
            ? t('voice.island.notName', { heard: hint.heard, phrase: s.wakePhrase })
            : phase === 'idle'
              ? t('voice.island.idle', { phrase: s.wakePhrase })
              : // The card shows the words in full; the island then only says what Jarvis is doing.
                phase === 'thinking' && note && !showCard
                ? t('voice.island.heard', { text: note })
                : phase === 'speaking' && note && !showCard
                  ? note
                  : phase === 'paused'
                    ? t('voice.island.paused', { s: pausedLeft, phrase: s.wakePhrase })
                    : t(`voice.island.${phase}`);
  // Waiting for the wake word: only a small dot, so it never covers a page title. It grows for anything else.
  const compact = phase === 'idle' && !muted && !hint && !showCard;
  const toggleMute = () => {
    setMuted(!muted);
    emitTour('voice.mute');
  };
  const warn = hint?.kind === 'problem' || hint?.kind === 'playBlocked';

  return (
    <>
      {on && s.glow && <VoiceAura phase={phase} />}
      {on && (
        <div className="pointer-events-none fixed inset-x-0 top-2 z-[60] flex flex-col items-center gap-2">
          <JarvisIsland
            ref={islandRef}
            phase={phase}
            muted={muted}
            compact={compact}
            warn={warn}
            label={label}
            idleTitle={t('voice.island.idle', { phrase: s.wakePhrase })}
            wakePhrase={s.wakePhrase}
            turns={turns}
            view={view}
            setView={setView}
            onMute={toggleMute}
            pauseControls={pauseControls}
          />
        </div>
      )}
      {suggest && (
        <div className="fixed right-4 bottom-4 z-[55] w-80 rounded-control border border-hairline bg-card p-4 shadow-lg">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Sparkles className="size-4" aria-hidden />
            {t('voice.suggest.title')}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{t('voice.suggest.body')}</p>
          <div className="mt-3 flex justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => save.mutate({ suggestionDismissed: true })}
            >
              {t('voice.suggest.later')}
            </Button>
            <Button size="sm" onClick={() => setWizard(true)}>
              {t('voice.suggest.cta')}
            </Button>
          </div>
        </div>
      )}
      <SetupWizard open={wizard} onOpenChange={setWizard} />
    </>
  );
}
