import { useTranslation } from 'react-i18next';
import {
  useCancelVoiceDownload,
  useDownloadPiperVoice,
  useDownloadSpeakerModel,
  useDownloadVoiceModel,
  useVoice,
  useVoiceDownloads,
} from '@/lib/voiceApi';
import { DownloadControl } from '../DownloadControl';
import { formatBytes } from '../voiceState';

/** The speech model and the voice lock model (both required), and the optional offline voices. */
export function ModelsStep({ onBackground }: { onBackground: () => void }) {
  const { t } = useTranslation();
  const s = useVoice().data;
  const download = useDownloadVoiceModel();
  const downloadSpeaker = useDownloadSpeakerModel();
  const downloadVoice = useDownloadPiperVoice();
  const cancel = useCancelVoiceDownload();
  const jobs = useVoiceDownloads().data ?? [];
  const jobOf = (id: string) => jobs.find((j) => j.id === id);
  const model = s?.models.find((m) => m.present) ?? s?.models[0];
  if (!s || !model) return null;

  return (
    <div className="grid gap-3">
      <p className="text-sm font-medium">{t('voice.wizard.modelTitle')}</p>
      <p className="text-sm text-muted-foreground">{t('voice.wizard.modelBody')}</p>
      <p className="text-sm">
        {t('voice.wizard.modelSize', { label: model.label, size: formatBytes(model.bytes) })}
      </p>
      {model.present ? (
        <p className="text-sm text-muted-foreground">{t('voice.wizard.modelHave')}</p>
      ) : (
        <DownloadControl
          job={jobOf(model.id)}
          onStart={() => download.mutate(model.id)}
          onCancel={() => cancel.mutate(model.id)}
          onBackground={onBackground}
          starting={download.isPending}
          idleLabel={t('voice.wizard.modelDownload')}
        />
      )}
      <p className="text-xs text-muted-foreground">{t('voice.wizard.whisperHint')}</p>
      {!s.tools.whisper && (
        <p role="alert" className="text-sm text-destructive">
          {s.tools.agentError
            ? t('voice.wizard.toolsAgentAway', { error: s.tools.agentError })
            : t('voice.wizard.toolsNoWhisper', {
                where: t(`voice.wizard.where.${s.tools.via}`),
              })}
        </p>
      )}
      {s.tools.whisper && !s.tools.edge && (
        <p className="text-xs text-muted-foreground">
          {t('voice.wizard.toolsNoEdge', { where: t(`voice.wizard.where.${s.tools.via}`) })}
        </p>
      )}
      <div className="grid gap-2 border-t pt-3">
        <p className="text-sm font-medium">{t('voice.wizard.speakerTitle')}</p>
        <p className="text-sm text-muted-foreground">{t('voice.wizard.speakerBody')}</p>
        <p className="text-xs text-muted-foreground">
          {t('voice.wizard.speakerLicence', { size: formatBytes(s.speaker.bytes) })}
        </p>
        {s.speaker.present ? (
          <p className="text-sm text-muted-foreground">{t('voice.wizard.modelHave')}</p>
        ) : (
          <DownloadControl
            job={jobOf('speaker-id')}
            onStart={() => downloadSpeaker.mutate()}
            onCancel={() => cancel.mutate('speaker-id')}
            onBackground={onBackground}
            starting={downloadSpeaker.isPending}
            idleLabel={t('voice.wizard.modelDownload')}
          />
        )}
      </div>
      <div className="grid gap-2 border-t pt-3">
        <p className="text-sm font-medium">{t('voice.wizard.offlineTitle')}</p>
        <p className="text-sm text-muted-foreground">{t('voice.wizard.offlineBody')}</p>
        {s.piper.voices.map((v) => (
          <div key={v.id} className="flex items-center justify-between gap-3 text-sm">
            <span>
              {t('voice.wizard.offlineVoice', {
                label: v.label,
                size: formatBytes(v.bytes),
              })}
            </span>
            {v.present ? (
              <span className="text-muted-foreground">{t('voice.wizard.offlineHave')}</span>
            ) : (
              <DownloadControl
                small
                job={jobOf(v.id)}
                onStart={() => downloadVoice.mutate(v.id)}
                onCancel={() => cancel.mutate(v.id)}
                onBackground={onBackground}
                starting={downloadVoice.isPending && downloadVoice.variables === v.id}
                idleLabel={t('voice.wizard.offlineDownload')}
              />
            )}
          </div>
        ))}
        {!s.piper.installed && (
          <p className="text-xs text-muted-foreground">{t('voice.wizard.offlineNoPiper')}</p>
        )}
      </div>
    </div>
  );
}
