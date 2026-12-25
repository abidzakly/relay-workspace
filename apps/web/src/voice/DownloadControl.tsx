import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import type { VoiceDownload } from '@/lib/voiceApi';
import { DownloadBar } from './DownloadBar';

/** Start, watch, cancel or send a download to the background. A half file reads "Continue". */
export function DownloadControl({
  job,
  onStart,
  onCancel,
  onBackground,
  starting,
  idleLabel,
  small,
}: {
  job: VoiceDownload | undefined;
  onStart: () => void;
  onCancel: () => void;
  onBackground: () => void;
  starting: boolean;
  idleLabel: string;
  small?: boolean;
}) {
  const { t } = useTranslation();
  if (job?.status === 'running')
    return (
      <div className="grid min-w-0 flex-1 gap-2">
        <DownloadBar job={job} />
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={onBackground}>
            {t('voice.download.background')}
          </Button>
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {t('voice.download.cancel')}
          </Button>
        </div>
      </div>
    );
  const resumable = job?.status === 'paused' || job?.status === 'failed';
  return (
    <div className="grid gap-1">
      {job?.status === 'failed' && (
        <p role="alert" className="text-xs text-destructive">
          {t('voice.download.failedInline', { error: job.error ?? '' })}
        </p>
      )}
      {job?.status === 'paused' && <DownloadBar job={job} />}
      <Button
        size={small ? 'sm' : 'default'}
        variant={small ? 'outline' : 'default'}
        onClick={onStart}
        disabled={starting}
      >
        {resumable ? t('voice.download.resume') : idleLabel}
      </Button>
    </div>
  );
}
