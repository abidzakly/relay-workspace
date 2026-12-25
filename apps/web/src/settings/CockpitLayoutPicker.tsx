import { useTranslation } from 'react-i18next';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { COCKPIT_LAYOUTS, useCockpitLayout, type CockpitLayout } from '@/store/cockpitLayout';

const NAME_KEY = {
  focus: 'settings.appearance.cockpitFocus',
  classic: 'settings.appearance.cockpitClassic',
} as const satisfies Record<CockpitLayout, string>;

/** A thumbnail of the layout: a rail beside a tall page, or a card above a dock. */
export function CockpitThumb({ layout }: { layout: CockpitLayout }) {
  return layout === 'focus' ? (
    <span aria-hidden className="flex h-full gap-1 p-1">
      <span className="w-3 rounded-[3px] bg-muted" />
      <span className="grid flex-1 content-between rounded-[3px] bg-card p-1">
        <span className="h-1 w-3/4 rounded-full bg-muted" />
        <span className="h-1.5 rounded-full border border-border" />
      </span>
    </span>
  ) : (
    <span aria-hidden className="grid h-full content-between justify-items-center p-1">
      <span className="h-[60%] w-[80%] rounded-[3px] bg-card" />
      <span className="h-1.5 w-1/2 rounded-full bg-muted" />
    </span>
  );
}

/** Appearance: the Cockpit's layout, with the picked one drawn beside the select. */
export function CockpitLayoutPicker() {
  const { t } = useTranslation();
  const layout = useCockpitLayout((s) => s.layout);
  const setLayout = useCockpitLayout((s) => s.setLayout);
  return (
    <div className="grid gap-1.5">
      <Label htmlFor="ap-cockpit">{t('settings.appearance.cockpitLayout')}</Label>
      <div className="flex items-center gap-3">
        <Select
          id="ap-cockpit"
          className="flex-1"
          value={layout}
          onChange={(e) => setLayout(e.target.value as CockpitLayout)}
        >
          {COCKPIT_LAYOUTS.map((id) => (
            <option key={id} value={id}>
              {t(NAME_KEY[id])}
            </option>
          ))}
        </Select>
        <span
          role="img"
          aria-label={t(NAME_KEY[layout])}
          className={cn(
            'h-9 w-16 shrink-0 overflow-hidden rounded-control border border-border bg-muted/50',
          )}
        >
          <CockpitThumb layout={layout} />
        </span>
      </div>
      <p className="text-xs text-muted-foreground">{t('settings.appearance.cockpitLayoutHint')}</p>
    </div>
  );
}
