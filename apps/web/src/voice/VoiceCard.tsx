import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { ErrorAlert, SectionCard } from '@/settings/SectionCard';
import {
  openVoiceFolder,
  useCancelVoiceDownload,
  useDeleteVoiceData,
  useDownloadNeuralWake,
  useVoiceDownloads,
  useSaveVoiceSettings,
  useVoice,
  commandListsOf,
  type VoiceSettings,
} from '@/lib/voiceApi';
import { wordsOf } from '@relay/shared';
import { DownloadControl } from './DownloadControl';
import { neuralCanHear } from './neuralWake';
import { SETUP_VERSION, SetupWizard, type SetupPart } from './SetupWizard';
import { formatBytes } from './voiceState';
import { CommandWords } from './CommandWordsEditor';
import { JarvisNotesEditor } from './JarvisNotesEditor';
import { JarvisReportsEditor } from './JarvisReportsEditor';

function Row({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <Label>{label}</Label>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      <Switch aria-label={label} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

function PartRow({
  label,
  hint,
  action,
  onClick,
}: {
  label: string;
  hint: string;
  action: string;
  onClick: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <p>{label}</p>
        <p className="text-muted-foreground">{hint}</p>
      </div>
      <Button variant="outline" size="sm" onClick={onClick}>
        {action}
      </Button>
    </div>
  );
}

/** Settings > This browser > Voice assistant: the switch, phrase, privacy options, and the voice data folder. */
export function VoiceCard() {
  const { t } = useTranslation();
  const q = useVoice();
  const save = useSaveVoiceSettings();
  const wipe = useDeleteVoiceData();
  const { confirm, confirmDialog } = useConfirm();
  const [wizard, setWizard] = useState(false);
  const [part, setPart] = useState<SetupPart>('all');
  const openWizard = (p: SetupPart) => {
    setPart(p);
    setWizard(true);
  };
  const [licenceOk, setLicenceOk] = useState(false);
  const getNeural = useDownloadNeuralWake();
  const cancelDl = useCancelVoiceDownload();
  const neuralJob = useVoiceDownloads().data?.find((j) => j.id === 'wake-neural');
  const s = q.data?.settings;
  const wordsAll = s ? wordsOf(commandListsOf(s)) : [];
  const wordsDone = wordsAll.filter(
    (w) => (q.data?.clips.words[w.slug] ?? 0) >= (q.data?.clips.target.word ?? 6),
  ).length;
  const set = (patch: Partial<VoiceSettings>) => save.mutate(patch);

  const toggle = (on: boolean) => {
    if (on && !s?.setupDone) openWizard('all');
    else set({ enabled: on });
  };
  const wipeAll = async () => {
    if (
      await confirm({
        title: t('voice.folder.deleteTitle'),
        description: t('voice.folder.deleteBody'),
        confirmLabel: t('voice.folder.deleteConfirm'),
        destructive: true,
      })
    )
      wipe.mutate();
  };

  return (
    <SectionCard id="voice" title={t('voice.title')} description={t('voice.description')}>
      {s && q.data && (
        <div className="grid gap-5">
          <Row
            label={t('voice.enable')}
            hint={t('voice.enableHint')}
            checked={s.enabled}
            onChange={toggle}
          />
          {s.setupDone && (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="voice-phrase">{t('voice.wakePhrase')}</Label>
                <div className="flex gap-2">
                  <Input
                    id="voice-phrase"
                    key={s.wakePhrase}
                    defaultValue={s.wakePhrase}
                    maxLength={40}
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (v && v !== s.wakePhrase) {
                        set({ wakePhrase: v });
                        openWizard('name');
                      }
                    }}
                  />
                </div>
                <p className="text-sm text-muted-foreground">{t('voice.wakePhraseHint')}</p>
              </div>
              {s.setupVersion < SETUP_VERSION && (
                <div
                  role="note"
                  className="grid gap-2 rounded-control border border-hairline px-4 py-3 text-sm"
                >
                  <p className="font-medium">{t('voice.upgrade.title')}</p>
                  <p className="text-muted-foreground">{t('voice.upgrade.body')}</p>
                  <div>
                    <Button size="sm" onClick={() => openWizard('all')}>
                      {t('voice.upgrade.cta')}
                    </Button>
                  </div>
                </div>
              )}
              <div className="grid gap-3 rounded-control border border-hairline px-4 py-3 text-sm">
                <p className="font-medium">{t('voice.parts.title')}</p>
                <PartRow
                  label={t('voice.parts.name')}
                  hint={t('voice.parts.nameCount', {
                    done: q.data.clips.wake,
                    count: q.data.clips.target.wake,
                  })}
                  action={t('voice.rerecord')}
                  onClick={() => openWizard('name')}
                />
                <PartRow
                  label={t('voice.parts.voice')}
                  hint={t('voice.parts.voiceCount', {
                    done: q.data.clips.voice,
                    count: q.data.clips.target.voice,
                  })}
                  action={t('voice.rerecord')}
                  onClick={() => openWizard('voice')}
                />
                <PartRow
                  label={t('voice.parts.commands')}
                  hint={t('voice.parts.commandsCount', {
                    done: wordsDone,
                    count: wordsAll.length,
                  })}
                  action={t('voice.rerecord')}
                  onClick={() => openWizard('commands')}
                />
                <PartRow
                  label={t('voice.parts.test')}
                  hint={t('voice.parts.testHint')}
                  action={t('voice.parts.run')}
                  onClick={() => openWizard('test')}
                />
              </div>
              <CommandWords onRecord={() => openWizard('commands')} />
              <JarvisNotesEditor />
              <JarvisReportsEditor settings={s} quiets={q.data.quiets ?? []} onChange={set} />
              <div className="grid gap-3 rounded-control border border-hairline px-4 py-3 text-sm">
                <p className="font-medium">{t('voice.neural.title')}</p>
                <p className="text-muted-foreground">{t('voice.neural.body')}</p>
                <p className="text-xs text-muted-foreground">{t('voice.neural.licence')}</p>
                {q.data.neural.present ? (
                  <Row
                    label={t('voice.neural.use')}
                    hint={
                      neuralCanHear(s.wakePhrase)
                        ? t('voice.neural.hintOk')
                        : t('voice.neural.hintName', { phrase: s.wakePhrase })
                    }
                    checked={s.neuralWake}
                    onChange={(v) => set({ neuralWake: v })}
                  />
                ) : (
                  <div className="grid gap-2">
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={licenceOk}
                        onChange={(e) => setLicenceOk(e.target.checked)}
                      />
                      <span>
                        {t('voice.neural.consent', { size: formatBytes(q.data.neural.bytes) })}
                      </span>
                    </label>
                    {licenceOk || neuralJob ? (
                      <DownloadControl
                        small
                        job={neuralJob}
                        onStart={() => getNeural.mutate()}
                        onCancel={() => cancelDl.mutate('wake-neural')}
                        onBackground={() => undefined}
                        starting={getNeural.isPending}
                        idleLabel={t('voice.neural.download')}
                      />
                    ) : null}
                  </div>
                )}
                <p className="text-xs text-muted-foreground" role="status">
                  {s.neuralWake && q.data.neural.present && neuralCanHear(s.wakePhrase)
                    ? t('voice.neural.activeFast')
                    : t('voice.neural.activeWhisper')}
                </p>
              </div>
              <Row
                label={t('voice.voiceLock')}
                hint={t('voice.voiceLockHint')}
                checked={s.voiceLock}
                onChange={(v) => set({ voiceLock: v })}
              />
              <Row
                label={t('voice.talkWhileThinking')}
                hint={t('voice.talkWhileThinkingHint')}
                checked={s.talkWhileThinking}
                onChange={(v) => set({ talkWhileThinking: v })}
              />
              <Row
                label={t('voice.wakeReply')}
                hint={t('voice.wakeReplyHint')}
                checked={s.wakeReply}
                onChange={(v) => set({ wakeReply: v })}
              />
              <label className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <span>
                  <span className="font-medium">{t('voice.brain.label')}</span>
                  <span className="block text-muted-foreground">{t('voice.brain.hint')}</span>
                </span>
                <Select
                  aria-label={t('voice.brain.label')}
                  className="w-48"
                  value={s.model}
                  onChange={(e) => set({ model: e.target.value })}
                >
                  <option value="">{t('voice.brain.default')}</option>
                  <option value="claude-haiku-5-5">Haiku 5.5</option>
                  <option value="claude-opus-5-5">Opus 5.5</option>
                </Select>
              </label>
              <label className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <span>
                  <span className="font-medium">{t('voice.followUp.label')}</span>
                  <span className="block text-muted-foreground">{t('voice.followUp.hint')}</span>
                </span>
                <Select
                  aria-label={t('voice.followUp.label')}
                  className="w-48"
                  value={String(s.followUpSeconds)}
                  onChange={(e) => set({ followUpSeconds: Number(e.target.value) })}
                >
                  {[0, 5, 8, 15].map((n) => (
                    <option key={n} value={n}>
                      {n === 0
                        ? t('voice.followUp.off')
                        : t('voice.followUp.seconds', { count: n })}
                    </option>
                  ))}
                </Select>
              </label>
              <Row
                label={t('voice.doubleConfirm')}
                hint={t('voice.doubleConfirmHint')}
                checked={s.doubleConfirm}
                onChange={(v) => set({ doubleConfirm: v })}
              />
              <Row
                label={t('voice.confirmAnswers')}
                hint={t('voice.confirmAnswersHint')}
                checked={s.confirmAnswers}
                onChange={(v) => set({ confirmAnswers: v })}
              />
              {!q.data.piper.installed && q.data.piper.voices.some((v) => v.present) && (
                <p className="text-xs text-muted-foreground" role="note">
                  {t('voice.noPiper')}
                </p>
              )}
              <Row
                label={t('voice.glow')}
                hint={t('voice.glowHint')}
                checked={s.glow}
                onChange={(v) => set({ glow: v })}
              />
            </>
          )}
          <div className="grid gap-2 rounded-control border border-hairline px-4 py-3 text-sm">
            <p className="font-medium">{t('voice.folder.title')}</p>
            <p className="break-all font-mono text-xs">{q.data.usage.path}</p>
            <p className="text-muted-foreground">
              {t('voice.folder.size', {
                size: formatBytes(q.data.usage.bytes),
                count: q.data.usage.files,
              })}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => void openVoiceFolder()}>
                {t('voice.folder.open')}
              </Button>
              <Button variant="outline" size="sm" onClick={() => void wipeAll()}>
                {t('voice.folder.deleteAll')}
              </Button>
            </div>
          </div>
          <div className="rounded-control border border-hairline px-4 py-3 text-sm">
            <p className="font-medium">{t('voice.leaves.title')}</p>
            <p className="mt-1 text-muted-foreground">{t('voice.leaves.body')}</p>
          </div>
          <ErrorAlert error={save.error ?? wipe.error} />
        </div>
      )}
      <SetupWizard open={wizard} onOpenChange={setWizard} part={part} />
      {confirmDialog}
    </SectionCard>
  );
}
