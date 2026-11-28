import { useQueryClient } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  API_PROVIDER_PRESETS,
  type AiProvidersConfig,
  type ApiProvider,
  type ClaudeBackend,
  type GlobalConfigPublic,
} from '@relay/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { describeError } from '@/lib/api';
import { useApiProviders, useSetApiKey } from '@/lib/aiProvidersApi';
import { cockpitKeys } from '@/lib/cockpitApi';
import { useSaveGlobal } from '@/lib/settingsApi';

/** Shown in this order: the two named providers, a custom one, then Anthropic's own key. */
const ORDER: readonly ApiProvider[] = ['zai', 'deepseek', 'compat', 'anthropic'];

/**
 * Settings > AI > Model APIs: keys for GLM (Z.ai), DeepSeek, a custom Anthropic-compatible API and the Anthropic API.
 * A key joins its provider to "Your engines" (AI actions); with one, Claude Code sessions can run on that provider.
 */
export function ApiProvidersBlock({ settings }: { settings: GlobalConfigPublic }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const info = useApiProviders().data ?? [];
  const save = useSaveGlobal();
  const cfg = settings.aiProviders;
  const patch = (p: (c: AiProvidersConfig) => AiProvidersConfig) =>
    save.mutate(
      { patch: (s) => ({ ...s, aiProviders: p(s.aiProviders) }) },
      { onSuccess: () => void qc.invalidateQueries({ queryKey: cockpitKeys.ai }) },
    );
  const backends = (['zai', 'deepseek', 'compat'] as const).filter(
    (p) => info.find((i) => i.provider === p)?.keySet,
  );

  return (
    <div className="grid gap-3">
      <p className="text-xs text-muted-foreground">{t('settings.aiProviders.hint')}</p>
      <ul className="grid gap-2">
        {ORDER.map((p) => (
          <ProviderRow
            key={p}
            provider={p}
            info={info.find((i) => i.provider === p)}
            cfg={cfg}
            disabled={save.isPending}
            onConfig={patch}
          />
        ))}
      </ul>
      <label className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-muted-foreground">{t('settings.aiProviders.claudeBackend')}</span>
        <Select
          aria-label={t('settings.aiProviders.claudeBackend')}
          className="max-w-64"
          value={cfg.claudeBackend ?? ''}
          disabled={save.isPending}
          onChange={(e) => {
            const v = (e.target.value || undefined) as ClaudeBackend | undefined;
            patch(({ claudeBackend: _old, ...rest }) => (v ? { ...rest, claudeBackend: v } : rest));
          }}
        >
          <option value="">{t('settings.aiProviders.anthropicLogin')}</option>
          {backends.map((p) => (
            <option key={p} value={p}>
              {p === 'compat' && cfg.compat.label
                ? cfg.compat.label
                : API_PROVIDER_PRESETS[p].label}
            </option>
          ))}
        </Select>
      </label>
      {cfg.claudeBackend && (
        <p className="text-xs text-muted-foreground">
          {t('settings.aiProviders.claudeBackendHint')}
        </p>
      )}
    </div>
  );
}

function ProviderRow({
  provider,
  info,
  cfg,
  disabled,
  onConfig,
}: {
  provider: ApiProvider;
  info: { keySet: boolean; fromEnv: boolean } | undefined;
  cfg: AiProvidersConfig;
  disabled: boolean;
  onConfig: (p: (c: AiProvidersConfig) => AiProvidersConfig) => void;
}) {
  const { t } = useTranslation();
  const setKey = useSetApiKey();
  const [draft, setDraft] = useState('');
  const preset = API_PROVIDER_PRESETS[provider];
  const label = provider === 'compat' && cfg.compat.label ? cfg.compat.label : preset.label;
  const keySet = info?.keySet ?? false;
  const busy = disabled || setKey.isPending;
  return (
    <li className="grid gap-2 rounded-surface border border-hairline px-4 py-3">
      <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
        <KeyRound aria-hidden className="size-3.5 text-muted-foreground" />
        {label}
        <span className="font-mono text-micro font-normal tracking-[0.06em] text-muted-foreground uppercase">
          {t(`settings.aiProviders.billing.${preset.billing}` as const)}
        </span>
        <span className="ml-auto text-xs font-normal text-muted-foreground">
          {info?.fromEnv
            ? t('settings.aiProviders.fromEnv')
            : keySet
              ? t('settings.aiProviders.keySet')
              : t('settings.aiProviders.noKey')}
        </span>
      </div>
      {!info?.fromEnv && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim().length < 8) return;
            setKey.mutate({ provider, key: draft.trim() }, { onSuccess: () => setDraft('') });
          }}
        >
          <Input
            type="password"
            autoComplete="off"
            aria-label={t('settings.aiProviders.keyLabel', { name: label })}
            placeholder={
              keySet ? t('settings.aiProviders.replaceKey') : t('settings.aiProviders.pasteKey')
            }
            className="max-w-72 font-mono text-xs"
            value={draft}
            disabled={busy}
            onChange={(e) => setDraft(e.target.value)}
          />
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={busy || draft.trim().length < 8}
          >
            {t('settings.aiProviders.save')}
          </Button>
          {keySet && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => setKey.mutate({ provider, key: null })}
            >
              {t('settings.aiProviders.remove')}
            </Button>
          )}
          {preset.keyUrl && (
            <a
              href={preset.keyUrl}
              target="_blank"
              rel="noreferrer"
              className="text-xs text-muted-foreground underline underline-offset-2"
            >
              {t('settings.aiProviders.getKey')}
            </a>
          )}
        </form>
      )}
      {setKey.error && <p className="text-xs text-destructive">{describeError(setKey.error)}</p>}
      {(provider === 'zai' || provider === 'deepseek') && (
        <label className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {t('settings.aiProviders.model')}
          <Select
            aria-label={t('settings.aiProviders.modelFor', { name: label })}
            className="h-8 w-auto text-xs"
            value={cfg[provider].model ?? ''}
            disabled={disabled}
            onChange={(e) => {
              const model = e.target.value || undefined;
              onConfig((c) => ({ ...c, [provider]: model ? { model } : {} }));
            }}
          >
            <option value="">
              {t('settings.aiProviders.presetModels', {
                default: preset.models?.default,
                fast: preset.models?.fast,
              })}
            </option>
            {preset.choices.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </Select>
        </label>
      )}
      {provider === 'compat' && (
        <div className="grid gap-2 sm:grid-cols-3">
          <CompatField
            label={t('settings.aiProviders.compatUrl')}
            placeholder="https://api.example.com/anthropic"
            value={cfg.compat.baseUrl}
            disabled={disabled}
            onSave={(baseUrl) => onConfig((c) => ({ ...c, compat: { ...c.compat, baseUrl } }))}
          />
          <CompatField
            label={t('settings.aiProviders.compatModel')}
            placeholder="model-id"
            value={cfg.compat.model}
            disabled={disabled}
            onSave={(model) => onConfig((c) => ({ ...c, compat: { ...c.compat, model } }))}
          />
          <CompatField
            label={t('settings.aiProviders.compatName')}
            placeholder={preset.label}
            value={cfg.compat.label}
            disabled={disabled}
            onSave={(label) => onConfig((c) => ({ ...c, compat: { ...c.compat, label } }))}
          />
        </div>
      )}
    </li>
  );
}

/** A text field saved on blur; empty clears it. */
function CompatField({
  label,
  placeholder,
  value,
  disabled,
  onSave,
}: {
  label: string;
  placeholder: string;
  value: string | undefined;
  disabled: boolean;
  onSave: (v: string | undefined) => void;
}) {
  return (
    <label className="grid gap-1 text-xs text-muted-foreground">
      {label}
      <Input
        key={value ?? ''}
        defaultValue={value ?? ''}
        placeholder={placeholder}
        className="font-mono text-xs"
        disabled={disabled}
        onBlur={(e) => {
          const v = e.target.value.trim() || undefined;
          if (v !== value) onSave(v);
        }}
      />
    </label>
  );
}
