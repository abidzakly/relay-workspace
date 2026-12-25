import { useTranslation } from 'react-i18next';
import {
  JARVIS_REPORT_GROUPS,
  type JarvisQuiet,
  type JarvisReportGroup,
  type NotificationEvent,
} from '@relay/shared';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { VoiceSettings } from '@/lib/voiceApi';

/**
 * Settings → Jarvis → Reports: the master switch, one switch per kind of news (grouped), and the chats and MRs it keeps
 * quiet about for now. Quiets are set and lifted by voice; this only shows them.
 */
export function JarvisReportsEditor({
  settings: s,
  quiets,
  onChange,
}: {
  settings: VoiceSettings;
  quiets: readonly JarvisQuiet[];
  onChange: (patch: Partial<VoiceSettings>) => void;
}) {
  const { t, i18n } = useTranslation();
  const off = new Set<NotificationEvent>(s.reportsOff);
  const setEvent = (event: NotificationEvent, on: boolean) => {
    const next = new Set(off);
    if (on) next.delete(event);
    else next.add(event);
    onChange({ reportsOff: [...next] });
  };
  const time = (ms: number) =>
    new Date(ms).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="grid gap-3 rounded-control border border-hairline px-4 py-3 text-sm">
      <p className="font-medium">{t('voice.reports.title')}</p>
      <p className="text-muted-foreground">{t('voice.reports.body')}</p>
      <div className="flex items-start justify-between gap-4">
        <div>
          <Label>{t('voice.reports.master')}</Label>
          <p className="text-muted-foreground">{t('voice.reports.masterHint')}</p>
        </div>
        <Switch
          aria-label={t('voice.reports.master')}
          checked={s.reports}
          onCheckedChange={(v) => onChange({ reports: v })}
        />
      </div>
      {s.reports &&
        (Object.keys(JARVIS_REPORT_GROUPS) as JarvisReportGroup[]).map((group) => (
          <fieldset key={group} className="grid gap-2">
            <legend className="mb-1 text-xs font-medium text-muted-foreground">
              {t(`voice.reports.groups.${group}`)}
            </legend>
            {JARVIS_REPORT_GROUPS[group].map((event) => {
              const label = t(`voice.reports.events.${event}`);
              return (
                <div key={event} className="flex items-center justify-between gap-4">
                  <span>{label}</span>
                  <Switch
                    aria-label={label}
                    checked={!off.has(event)}
                    onCheckedChange={(v) => setEvent(event, v)}
                  />
                </div>
              );
            })}
          </fieldset>
        ))}
      {quiets.length > 0 && (
        <div className="grid gap-1">
          <p className="text-xs font-medium text-muted-foreground">{t('voice.reports.quiets')}</p>
          <ul className="grid gap-1">
            {quiets.map((q) => (
              <li key={q.key} className="flex justify-between gap-4">
                <span className="truncate">{q.label}</span>
                <span className="shrink-0 text-muted-foreground">
                  {t('voice.reports.quietUntil', { time: time(q.until) })}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">{t('voice.reports.quietsHint')}</p>
        </div>
      )}
    </div>
  );
}
