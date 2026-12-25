import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useShowcaseStore } from '@/components/ShowcaseDialog';
import { Button } from '@/components/ui/button';
import { useFeatures } from '@/lib/features';
import { useUnsupported } from '@/lib/systemApi';
import { useVoice } from '@/lib/voiceApi';
import { buildChapters } from '@/tour/chapters';
import { useTourProgress } from '@/tour/useTourProgress';

/** Every tour chapter with where it stands, and a button to play just that one again. */
export function TourReplay() {
  const { t } = useTranslation();
  const features = useFeatures();
  const unsupported = useUnsupported();
  const voice = useVoice().data?.settings;
  const replay = useShowcaseStore((s) => s.replay);
  const progress = useTourProgress();
  const voiceOn = !!voice?.enabled && !!voice.setupDone;
  const chapters = useMemo(
    () => buildChapters({ features, unsupported, voiceOn }),
    [features, unsupported, voiceOn],
  );
  return (
    <div className="grid gap-2">
      <p className="type-micro text-muted-foreground">{t('tour.replay')}</p>
      <ul className="flex flex-wrap gap-2">
        {chapters.map((c) => (
          <li key={c.id}>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                progress.reset(c.id);
                replay(c.id);
              }}
            >
              {t(`tour.chapters.${c.id as 'around'}`)}
              <span className="text-xs text-muted-foreground">
                {t(`tour.state.${progress.stateOf(c.id)}`)}
              </span>
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
