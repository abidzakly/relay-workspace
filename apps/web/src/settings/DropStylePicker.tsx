import { useTranslation } from 'react-i18next';
import { DropOverlay } from '@/components/dropzone/DropOverlay';
import type { DragPreview } from '@/components/dropzone/useDropzone';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { DROP_STYLES, useDropStore, type DropStyle } from '@/store/dropzone';

const NAME_KEY = {
  veil: 'settings.appearance.dropVeil',
  pad: 'settings.appearance.dropPad',
} as const satisfies Record<DropStyle, string>;

const SAMPLE: DragPreview = {
  items: [{ type: 'image/png', ok: true }],
  rejected: false,
  reason: null,
};

/** Appearance: how upload areas look while files are dragged over them, with the picked look shown beside the select. */
export function DropStylePicker() {
  const { t } = useTranslation();
  const style = useDropStore((s) => s.style);
  const setStyle = useDropStore((s) => s.setStyle);
  return (
    <div className="grid gap-1.5">
      <Label htmlFor="ap-drop">{t('settings.appearance.dropStyle')}</Label>
      <div className="flex items-center gap-3">
        <Select
          id="ap-drop"
          className="flex-1"
          value={style}
          onChange={(e) => setStyle(e.target.value as DropStyle)}
        >
          {DROP_STYLES.map((id) => (
            <option key={id} value={id}>
              {t(NAME_KEY[id])}
            </option>
          ))}
        </Select>
        <span
          role="img"
          aria-label={t('settings.appearance.dropPreview', { name: t(NAME_KEY[style]) })}
          className="relative h-9 w-16 shrink-0 overflow-hidden rounded-control border border-border"
        >
          <span aria-hidden className="grid h-full gap-1 p-1.5">
            <span className="h-1.5 w-3/4 rounded-full bg-muted" />
            <span className="h-1.5 w-1/2 rounded-full bg-muted" />
          </span>
          <DropOverlay drag={SAMPLE} title="" compact style={style} />
        </span>
      </div>
    </div>
  );
}
