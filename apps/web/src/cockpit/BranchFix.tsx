import { isSafeBranchName } from '@relay/shared';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';

/** The card's branch name breaks a git rule: the corrected name the card starts on, editable. */
export function BranchFix({
  title,
  value,
  disabled,
  onChange,
}: {
  /** The card's title, for the field's label. */
  title: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const ok = isSafeBranchName(value);
  return (
    <div className="grid gap-1">
      <p className="text-xs text-muted-foreground">{t('cockpit.bulkStart.row.badBranch')}</p>
      <Input
        aria-label={t('cockpit.bulkStart.row.branchLabel', { title })}
        aria-invalid={!ok}
        className="font-mono text-xs"
        value={value}
        disabled={disabled}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
      />
      {!ok && (
        <p className="text-xs text-destructive">{t('cockpit.bulkStart.row.branchStillBad')}</p>
      )}
    </div>
  );
}
