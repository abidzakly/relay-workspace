import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Switch } from '@/components/ui/switch';

/** "Grill me first" on a card start: the agent interviews the user on open decisions before it plans. */
export function GrillToggle({
  checked,
  onChange,
  disabled,
  bulk,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  /** The bulk start: one switch for every card of the batch. */
  bulk?: boolean;
}) {
  const { t } = useTranslation();
  const hint = useId();
  return (
    <div className="grid gap-1">
      <label className="flex items-center gap-3 text-sm font-medium">
        <Switch
          checked={checked}
          onCheckedChange={onChange}
          aria-describedby={hint}
          {...(disabled !== undefined ? { disabled } : {})}
        />
        {t('cockpit.startCard.grill')}
      </label>
      <p id={hint} className="text-xs text-muted-foreground">
        {bulk ? t('cockpit.startCard.grillBulkHint') : t('cockpit.startCard.grillHint')}
      </p>
    </div>
  );
}
