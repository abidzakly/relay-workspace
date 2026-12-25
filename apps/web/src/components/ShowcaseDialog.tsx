import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { create } from 'zustand';
import { useFeatures } from '@/lib/features';
import { useSettings } from '@/lib/settingsApi';
import { useMarkShowcaseSeen } from '@/lib/showcaseApi';
import { useUnsupported } from '@/lib/systemApi';
import { useVoice } from '@/lib/voiceApi';
import { useSetupCheck } from '@/settings/setupCheck';
import { buildChapters } from '@/tour/chapters';
import { Overture } from '@/tour/overture/Overture';
import { shouldAutoOpen } from '@/tour/progress';
import { emitTour, useTourBus } from '@/tour/tourBus';
import { TourOverlay, type StepCopy } from '@/tour/TourOverlay';
import { useTourProgress } from '@/tour/useTourProgress';

/**
 * Whether the tour is running, and which chapter alone (a replay). `open` is read by the voice suggestion, which waits
 * for the tour to be out of the way. Opened by hand from Settings > General > Features and the command palette.
 */
export const useShowcaseStore = create<{
  open: boolean;
  /** Set: play only this chapter. Null: play every chapter from the first. */
  only: string | null;
  setOpen: (v: boolean) => void;
  replay: (chapter: string) => void;
}>((set) => ({
  open: false,
  only: null,
  setOpen: (open) => set({ open, only: null }),
  replay: (chapter) => set({ open: true, only: chapter }),
}));

/**
 * The feature tour: chapters of spotlights on the real UI, with short missions. Opens by itself once, after the
 * first-start question is answered; leaving, finishing or skipping all count as seen (`state.showcase.seen`), and each
 * chapter remembers where it stopped, so Settings can replay any one.
 */
export function ShowcaseDialog() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const settings = useSettings().data;
  const features = useFeatures();
  const unsupported = useUnsupported();
  const voice = useVoice().data?.settings;
  const { items: setupItems } = useSetupCheck();
  const markSeen = useMarkShowcaseSeen();
  const progress = useTourProgress();
  const open = useShowcaseStore((s) => s.open);
  const only = useShowcaseStore((s) => s.only);
  const [index, setIndex] = useState(0);
  // The overture plays once, on the very first run; a replay or a manual open goes straight to the chapters.
  const [overture, setOverture] = useState<'idle' | 'playing' | 'done'>('idle');

  const voiceOn = !!voice?.enabled && !!voice.setupDone;
  const chapters = useMemo(
    () => buildChapters({ features, unsupported, voiceOn }),
    [features, unsupported, voiceOn],
  );
  const playlist = useMemo(
    () => (only ? chapters.filter((c) => c.id === only) : chapters),
    [chapters, only],
  );

  // First run: once the first-start question is answered and nothing was seen before.
  const auto =
    settings !== undefined &&
    settings.profile.releasesMobileApp !== null &&
    shouldAutoOpen(
      progress.state,
      chapters.map((c) => c.id),
    );
  useEffect(() => {
    if (auto && !open) useShowcaseStore.getState().setOpen(true);
  }, [auto, open]);

  // Where to start: the first chapter not yet done (a fresh run) or the one being replayed.
  useEffect(() => {
    if (!open) return;
    useTourBus.getState().reset();
    const fresh =
      !only &&
      progress.state &&
      !progress.state.seen &&
      Object.keys(progress.state.chapters).length === 0;
    setOverture(fresh ? 'playing' : 'done');
    const first = only
      ? 0
      : Math.max(
          0,
          playlist.findIndex((c) => progress.stateOf(c.id) !== 'done'),
        );
    setIndex(first);
    // `playlist` and `progress` change as data loads; only a fresh open picks the start.
  }, [open, only]);

  // A page mission is done by really being on the page.
  useEffect(() => {
    if (open) emitTour(`page:${location.pathname}`);
  }, [open, location.pathname]);

  const stop = useCallback(() => {
    useShowcaseStore.getState().setOpen(false);
    markSeen.mutate();
  }, [markSeen]);
  const advance = useCallback(() => {
    useTourBus.getState().reset();
    if (index + 1 < playlist.length) setIndex(index + 1);
    else stop();
  }, [index, playlist.length, stop]);

  const chapter = open ? playlist[index] : undefined;
  const copy = useCallback(
    (id: string): StepCopy => {
      // Step ids come from `chapters.ts`; a task line exists only for steps with a mission.
      const key = `tour.steps.${id}` as 'tour.steps.palette';
      const taskKey = `${key}.task` as 'tour.steps.palette.task';
      return {
        title: t(`${key}.title`),
        body: t(`${key}.body`),
        ...(i18n.exists(taskKey) ? { task: String(t(taskKey)) } : {}),
      };
    },
    [t, i18n],
  );
  const playOverture = useCallback(() => setOverture('done'), []);
  if (open && overture !== 'done') {
    return overture === 'playing' ? <Overture onDone={playOverture} /> : null;
  }
  if (!chapter) return null;

  const isFinish = chapter.id === 'finish';
  return (
    <TourOverlay
      key={chapter.id}
      chapter={chapter}
      startAt={progress.resumeOf(chapter.id)}
      copy={(id) => {
        const c = copy(id);
        // The last chapter says how much is left to set up.
        return id === 'setup' && setupItems.length > 0
          ? { ...c, body: `${c.body} ${t('tour.setupLeft', { count: setupItems.length })}` }
          : c;
      }}
      onStep={(step) => progress.save(chapter.id, 'started', step)}
      onDone={() => {
        progress.save(chapter.id, 'done');
        if (isFinish) void navigate('/settings');
        advance();
      }}
      onSkip={() => {
        progress.save(chapter.id, 'skipped');
        advance();
      }}
      onExit={stop}
    />
  );
}
