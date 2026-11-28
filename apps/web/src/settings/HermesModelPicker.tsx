import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { MODEL_ID_RE, type HermesModel } from '@relay/shared';
import { Input } from '@/components/ui/input';
import { useAgentModels } from '@/lib/cockpitApi';

/** A Hermes model's line in the list: name, provider, and whether it is free. */
const describe = (m: HermesModel, free: string) =>
  [m.label, m.provider, m.free ? free : null].filter(Boolean).join(' · ');

/**
 * Hermes offers hundreds of models across its providers, too many for a dropdown: a text field that filters as you
 * type (the browser's own suggestion list), taking any `provider:model` id. Empty = Hermes' own default.
 */
export function HermesModelPicker({
  value,
  onChange,
  label,
  disabled,
}: {
  value: string | undefined;
  onChange: (id: string | undefined) => void;
  label: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const listId = useId();
  const hermes = useAgentModels().data?.hermes;
  const models = hermes?.models ?? [];
  const known = value ? models.find((m) => m.id === value) : undefined;
  return (
    <div className="grid gap-1">
      <Input
        key={value ?? ''}
        list={listId}
        aria-label={label}
        className="w-80 font-mono text-xs"
        placeholder={t('settings.hermes.modelPlaceholder', {
          model: hermes?.defaultId ?? t('settings.aiEngines.agentDefault'),
        })}
        defaultValue={value ?? ''}
        disabled={disabled}
        onBlur={(e) => {
          const v = e.target.value.trim();
          if (!v) {
            if (value !== undefined) onChange(undefined);
          } else if (v !== value && MODEL_ID_RE.test(v) && v.includes(':')) {
            onChange(v);
          } else {
            e.target.value = value ?? '';
          }
        }}
      />
      <datalist id={listId}>
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {describe(m, t('settings.hermes.free'))}
          </option>
        ))}
      </datalist>
      <span className="text-xs text-muted-foreground">
        {known
          ? describe(known, t('settings.hermes.free'))
          : t('settings.hermes.modelCount', { count: models.length })}
      </span>
    </div>
  );
}

/** The thinking levels a Hermes model takes, as Hermes lists them; empty when unknown. */
export function useHermesEfforts(model: string | undefined): string[] | null {
  const hermes = useAgentModels().data?.hermes;
  const id = model ?? hermes?.defaultId ?? undefined;
  const m = id ? hermes?.models.find((x) => x.id === id) : undefined;
  return m && m.efforts.length > 0 ? m.efforts : null;
}
