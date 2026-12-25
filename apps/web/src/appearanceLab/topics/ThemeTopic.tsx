import { useTranslation } from 'react-i18next';
import { WakeDreamSwitch } from '@/components/ThemeToggle';
import { LANGS } from '@/i18n';
import { useSetLang } from '@/i18n/useSetLang';
import { useUiStore } from '@/store/ui';
import { Choices, Group, Toggle, TopicHead } from '../parts';

/** Wake / Dream / Auto, Lightweight mode and the UI language. The whole lab follows them. */
export function ThemeTopic() {
  const { t } = useTranslation();
  const lightweight = useUiStore((s) => s.lightweight);
  const setLightweight = useUiStore((s) => s.setLightweight);
  const setTheme = useUiStore((s) => s.setTheme);
  const lang = useUiStore((s) => s.lang);
  const setLang = useSetLang();
  return (
    <div className="grid gap-5">
      <TopicHead
        intro={t('appearanceLab.theme.intro')}
        onReset={() => {
          setTheme('system');
          setLightweight(false);
        }}
      />
      <div className="grid gap-5 sm:grid-cols-2">
        <Group title={t('appearanceLab.theme.theme')}>
          <WakeDreamSwitch className="w-fit" />
        </Group>
        <Group title={t('settings.appearance.language')}>
          <Choices
            id="lang"
            label={t('settings.appearance.language')}
            value={lang}
            options={LANGS.map((l) => ({ value: l.id, label: l.label }))}
            onPick={setLang}
          />
        </Group>
      </div>
      <Toggle
        id="lab-lightweight"
        label={t('settings.appearance.lightweight')}
        hint={t('settings.appearance.lightweightHint')}
        checked={lightweight}
        onChange={setLightweight}
      />
    </div>
  );
}
