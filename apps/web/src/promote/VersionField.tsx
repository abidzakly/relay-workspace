import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { bumpLaneVersion, buildOf, isLaneVersion, type VersionPart } from '@relay/shared';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

const PARTS: readonly VersionPart[] = ['patch', 'minor', 'major'];

/**
 * The version a promotion sets: Relay's suggestion first, the quick choices (next patch, minor, major of what the target
 * has now), and a field to type any other. A lane version never carries `-alpha`, so one that does is refused here
 * before the server refuses it too.
 */
export function VersionField({
  from,
  suggested,
  value,
  onChange,
  label,
}: {
  /** The version on the target branch now. */
  from: string | null;
  suggested: string | null;
  value: string;
  onChange: (v: string) => void;
  label?: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const build = buildOf(suggested);
  const trimmed = value.trim();
  const invalid = trimmed !== '' && !isLaneVersion(trimmed);
  const choices = PARTS.map((p) => ({ part: p, v: bumpLaneVersion(from, p, build) })).filter(
    (c): c is { part: VersionPart; v: string } => c.v !== null,
  );
  return (
    <div className="grid gap-2">
      <label htmlFor={id} className="type-micro">
        {label ?? t('promote.version.label')}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <span className="pb-label text-muted-foreground">{from ?? '—'}</span>
        <span aria-hidden className="text-muted-foreground">
          →
        </span>
        <Input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={suggested ?? '1.0.0+1'}
          aria-invalid={invalid}
          aria-describedby={`${id}-hint`}
          className="h-9 w-44 font-mono"
          spellCheck={false}
          autoComplete="off"
        />
        <span
          role="group"
          aria-label={t('promote.version.choices')}
          className="flex flex-wrap gap-1"
        >
          {suggested && (
            <Chip active={trimmed === suggested} onClick={() => onChange(suggested)}>
              {t('promote.version.suggested')}
            </Chip>
          )}
          {choices.map((c) => (
            <Chip key={c.part} active={trimmed === c.v} onClick={() => onChange(c.v)}>
              {t(`promote.version.${c.part}`)} <span className="font-mono">{c.v}</span>
            </Chip>
          ))}
        </span>
      </div>
      <p
        id={`${id}-hint`}
        className={cn('text-xs', invalid ? 'text-destructive' : 'text-muted-foreground')}
      >
        {invalid ? t('promote.version.invalid') : t('promote.version.hint')}
      </p>
    </div>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'rounded-full border px-2.5 py-1 text-xs transition-colors',
        active
          ? 'border-foreground bg-foreground text-background'
          : 'border-hairline text-muted-foreground hover:border-foreground hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}
