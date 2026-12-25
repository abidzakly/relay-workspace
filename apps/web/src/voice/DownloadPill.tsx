import { Download } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@/components/toast';
import { downloadPercent, useVoiceDownloads, voiceKeys, type VoiceDownload } from '@/lib/voiceApi';
import { cn } from '@/lib/utils';
import { useVoiceState } from './voiceState';

/**
 * Shown while a voice model downloads in the background (like the Relay update pill): the name and the percentage,
 * a click brings the setup wizard back. A toast tells when a download finished or failed.
 */
export function DownloadPill({ className }: { className?: string }) {
  const { t } = useTranslation();
  const jobs = useVoiceDownloads().data ?? [];
  const setWizardOpen = useVoiceState((st) => st.setWizardOpen);
  const qc = useQueryClient();
  const last = useRef<Map<string, VoiceDownload['status']>>(new Map());

  useEffect(() => {
    for (const j of jobs) {
      const before = last.current.get(j.id);
      // Only a job seen running can finish here, so a page load never replays an old result.
      if (before === 'running' && j.status === 'done') {
        toast.success(t('voice.download.done', { label: j.label }));
        void qc.invalidateQueries({ queryKey: voiceKeys.status }); // the wizard unlocks Next
      }
      if (before === 'running' && j.status === 'failed')
        toast.error(t('voice.download.failed', { label: j.label, error: j.error ?? '' }));
      last.current.set(j.id, j.status);
    }
  }, [jobs, t, qc]);

  const running = jobs.filter((j) => j.status === 'running');
  if (running.length === 0) return null;
  const first = running[0]!;
  const detail =
    running.length > 1
      ? t('voice.download.pillMany', { count: running.length })
      : `${first.label} · ${downloadPercent(first)}%`;
  return (
    <button
      type="button"
      onClick={() => setWizardOpen(true)}
      aria-label={t('voice.download.pillAria')}
      title={t('voice.download.pillAria')}
      className={cn(
        'group inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border border-hairline px-2 py-0.5 type-micro text-foreground transition-colors hover:bg-accent',
        className,
      )}
    >
      <Download className="size-3 shrink-0" aria-hidden />
      <span className="truncate text-muted-foreground">{detail}</span>
    </button>
  );
}
