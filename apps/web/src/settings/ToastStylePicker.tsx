import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from '@/components/toast';
import { resetIslandPosition, useIslandPlacement } from '@/components/toast/island';
import { DEFAULT_SLOT } from '@/components/toast/islandSlots';
import { TOAST_LAYOUTS, useToastPrefs, type ToastLayout } from '@/components/toast/prefs';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';

/** Appearance: how toasts look, and whether they play. Picking one shows a sample right away. */
export function ToastStylePicker() {
  const { t } = useTranslation();
  const layout = useToastPrefs((s) => s.layout);
  const setLayout = useToastPrefs((s) => s.setLayout);
  const expressive = useToastPrefs((s) => s.expressive);
  const setExpressive = useToastPrefs((s) => s.setExpressive);
  const sample = () => toast.success(t('settings.appearance.toastSample'));
  const island = useIslandPlacement();
  return (
    <>
      <div className="grid gap-1.5">
        <Label htmlFor="ap-toast">{t('settings.appearance.toast')}</Label>
        <Select
          id="ap-toast"
          value={layout}
          onChange={(e) => {
            setLayout(e.target.value as ToastLayout);
            sample();
          }}
        >
          {TOAST_LAYOUTS.map((id) => (
            <option key={id} value={id}>
              {t(`toast.layouts.${id}`)}
            </option>
          ))}
        </Select>
        <p className="text-xs text-muted-foreground">
          {t(`toast.layouts.${layout}Hint`)}{' '}
          <Link
            to="/appearance?topic=toasts"
            className="underline underline-offset-4 hover:text-foreground"
          >
            {t('settings.appearance.toastLab')}
          </Link>
        </p>
      </div>
      <div className="flex items-center justify-between gap-3">
        <div className="grid gap-0.5">
          <p className="text-sm leading-none font-medium">
            {t('toast.island.position')}: {t(`toast.island.slots.${island.slot}`)}
          </p>
          <p className="text-xs text-muted-foreground">{t('toast.island.positionHint')}</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={island.slot === DEFAULT_SLOT}
          onClick={resetIslandPosition}
        >
          {t('toast.island.resetShort')}
        </Button>
      </div>
      <div className="flex items-center justify-between gap-3">
        <div className="grid gap-0.5">
          <Label htmlFor="ap-toast-expressive">{t('settings.appearance.toastExpressive')}</Label>
          <p className="text-xs text-muted-foreground">
            {t('appearanceLab.toasts.expressiveHint')}
          </p>
        </div>
        <Switch
          id="ap-toast-expressive"
          checked={expressive}
          onCheckedChange={(on) => {
            setExpressive(on);
            if (on) sample();
          }}
        />
      </div>
    </>
  );
}
