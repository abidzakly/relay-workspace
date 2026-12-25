import { useTranslation } from 'react-i18next';
import { downloadPercent, type VoiceDownload } from '@/lib/voiceApi';
import { formatBytes } from './voiceState';

/** A download's progress: a bar with the megabytes and the percentage. */
export function DownloadBar({ job }: { job: VoiceDownload }) {
  const { t } = useTranslation();
  const pct = downloadPercent(job);
  return (
    <div className="grid gap-1">
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={job.label}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full bg-primary transition-[width] duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="text-xs text-muted-foreground tabular-nums">
        {t('voice.download.progress', {
          done: formatBytes(job.received),
          total: formatBytes(job.total),
          pct,
        })}
      </p>
    </div>
  );
}
