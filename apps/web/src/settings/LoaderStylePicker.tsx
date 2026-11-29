import { useTranslation } from 'react-i18next';
import { Spinner } from '@/components/loading';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { LOADER_STYLES, useLoaderStore, type LoaderStyle } from '@/store/loader';

const NAME_KEY = {
  baton: 'settings.appearance.loaderBaton',
  orb: 'settings.appearance.loaderOrb',
  ink: 'settings.appearance.loaderInk',
} as const satisfies Record<LoaderStyle, string>;

/** Appearance: which mark Relay draws while it loads, with the picked one playing beside the select. */
export function LoaderStylePicker() {
  const { t } = useTranslation();
  const style = useLoaderStore((s) => s.style);
  const setStyle = useLoaderStore((s) => s.setStyle);
  return (
    <div className="grid gap-1.5">
      <Label htmlFor="ap-loader">{t('settings.appearance.loader')}</Label>
      <div className="flex items-center gap-3">
        <Select
          id="ap-loader"
          className="flex-1"
          value={style}
          onChange={(e) => setStyle(e.target.value as LoaderStyle)}
        >
          {LOADER_STYLES.map((id) => (
            <option key={id} value={id}>
              {t(NAME_KEY[id])}
            </option>
          ))}
        </Select>
        <span className="grid size-9 shrink-0 place-items-center rounded-full border border-border">
          <Spinner
            className="size-5"
            label={t('settings.appearance.loaderPreview', { name: t(NAME_KEY[style]) })}
          />
        </span>
      </div>
    </div>
  );
}
