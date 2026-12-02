import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MODEL_ID_RE, type HermesModel } from '@relay/shared';
import { Combobox } from '@/components/Combobox';
import { useAgentModels } from '@/lib/cockpitApi';

/** A Hermes model's line in the list: name, provider, and whether it is free. */
const describe = (m: HermesModel, free: string) =>
  [m.label, m.provider, m.free ? free : null].filter(Boolean).join(' · ');

/**
 * Hermes offers hundreds of models across its providers, too many for a plain dropdown: a field that filters its list
 * as you type and takes any `provider:model` id. Empty = Hermes' own default.
 */
export function HermesModelPicker({
  value,
  onChange,
  label,
  disabled,
  className = 'w-80',
}: {
  value: string | undefined;
  onChange: (id: string | undefined) => void;
  label: string;
  disabled?: boolean;
  /** The field's width; a matrix cell passes `w-full`. */
  className?: string;
}) {
  const { t } = useTranslation();
  const hermes = useAgentModels().data?.hermes;
  const models = hermes?.models ?? [];
  const known = value ? models.find((m) => m.id === value) : undefined;
  // What the field shows; it goes back to the saved id when the text is not one Hermes takes.
  const [text, setText] = useState(value ?? '');
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    setText(value ?? '');
  }
  return (
    <div className="grid min-w-0 gap-1">
      <Combobox
        label={label}
        className={className}
        inputClassName="font-mono text-xs"
        placeholder={t('settings.hermes.modelPlaceholder', {
          model: hermes?.defaultId ?? t('settings.aiEngines.agentDefault'),
        })}
        value={text}
        disabled={disabled}
        onChange={setText}
        options={models.map((m) => ({
          value: m.id,
          // The row already shows the id (provider included): the hint adds only what the id does not say.
          hint: [m.id.includes(m.label) ? null : m.label, m.free ? t('settings.hermes.free') : null]
            .filter(Boolean)
            .join(' · '),
        }))}
        onCommit={(raw) => {
          const v = raw.trim();
          if (!v) {
            if (value !== undefined) onChange(undefined);
          } else if (v !== value && MODEL_ID_RE.test(v) && v.includes(':')) {
            onChange(v);
          } else {
            setText(value ?? '');
          }
        }}
      />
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
