import { ExternalLink, KeyRound, LogIn } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { describeError } from '@/lib/api';
import { useAgentModels } from '@/lib/cockpitApi';
import {
  useHermesAction,
  useHermesKeyProviders,
  useHermesLogin,
  useRefreshAiModels,
  useStartHermesLogin,
} from '@/lib/hermesApi';

/**
 * Settings > AI > Hermes: the providers Hermes is logged in to on the Mac, with a log-out each; an API key for any
 * provider Hermes knows (stored in Hermes' own credential pool, so the `hermes` CLI uses it too; Relay keeps nothing);
 * and a Nous Portal sign-in (a device code shown here, confirmed in the browser). Hidden when Hermes is not installed.
 */
export function HermesBlock() {
  const { t } = useTranslation();
  const hermes = useAgentModels().data?.hermes;
  const action = useHermesAction();
  if (!hermes) return null;
  return (
    <div className="grid gap-3">
      <p className="text-xs text-muted-foreground">
        {t('settings.hermes.hint', {
          count: hermes.models.length,
          model: hermes.defaultId ?? t('settings.aiEngines.agentDefault'),
        })}
      </p>
      <ul className="grid gap-1.5">
        {hermes.providers.length === 0 && (
          <li className="text-xs text-muted-foreground">{t('settings.hermes.noProviders')}</li>
        )}
        {hermes.providers.map((p) => (
          <li
            key={p.id}
            className="flex flex-wrap items-center gap-2 rounded-surface border border-hairline px-3 py-2 text-sm"
          >
            <KeyRound aria-hidden className="size-3.5 text-muted-foreground" />
            <span className="font-mono text-xs">{p.id}</span>
            <span className="text-xs text-muted-foreground">
              {t('settings.hermes.credentials', { count: p.credentials })}
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="ml-auto"
              disabled={action.isPending}
              onClick={() => action.mutate({ op: 'logout', provider: p.id })}
            >
              {t('settings.hermes.logout')}
            </Button>
          </li>
        ))}
      </ul>
      {action.error && <p className="text-xs text-destructive">{describeError(action.error)}</p>}
      <NousLogin />
      <AddKey />
    </div>
  );
}

function NousLogin() {
  const { t } = useTranslation();
  const start = useStartHermesLogin();
  const action = useHermesAction();
  const refresh = useRefreshAiModels();
  const [id, setId] = useState<string | null>(null);
  const login = useHermesLogin(id);
  const state = login.data ?? start.data ?? null;
  // Once per login that ends well: the new provider's models show up.
  const refreshed = useRef<string | null>(null);
  useEffect(() => {
    if (state?.done && state.ok && refreshed.current !== state.id) {
      refreshed.current = state.id;
      void refresh();
    }
  });
  const running = id !== null && !state?.done;
  return (
    <div className="grid gap-2 rounded-surface border border-hairline px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={running || start.isPending}
          onClick={() =>
            start.mutate('nous', {
              onSuccess: (s) => setId(s.id),
            })
          }
        >
          <LogIn aria-hidden className="size-3.5" />
          {t('settings.hermes.nousLogin')}
        </Button>
        {running && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              if (id) action.mutate({ op: 'cancelLogin', id });
              setId(null);
            }}
          >
            {t('settings.hermes.cancel')}
          </Button>
        )}
      </div>
      {running && (
        <div className="grid gap-1 text-sm" role="status">
          {state?.url ? (
            <>
              <a
                href={state.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 underline underline-offset-2"
              >
                {t('settings.hermes.openSignIn')}
                <ExternalLink aria-hidden className="size-3.5" />
              </a>
              {state.code && (
                <span className="text-xs text-muted-foreground">
                  {t('settings.hermes.code')}{' '}
                  <code className="font-mono text-sm text-foreground">{state.code}</code>
                </span>
              )}
              <span className="text-xs text-muted-foreground">{t('settings.hermes.waiting')}</span>
            </>
          ) : (
            <span className="text-xs text-muted-foreground">{t('settings.hermes.starting')}</span>
          )}
        </div>
      )}
      {state?.done && (
        <p className={state.ok ? 'text-xs text-success' : 'text-xs text-destructive'} role="status">
          {state.ok
            ? t('settings.hermes.loggedIn')
            : t('settings.hermes.loginFailed', {
                why: state.output.trim().split('\n').slice(-1)[0] ?? '',
              })}
        </p>
      )}
      {start.error && <p className="text-xs text-destructive">{describeError(start.error)}</p>}
    </div>
  );
}

function AddKey() {
  const { t } = useTranslation();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState('');
  const [key, setKey] = useState('');
  const providers = useHermesKeyProviders(open);
  const action = useHermesAction();
  const valid = /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(provider) && key.trim().length >= 8;
  if (!open) {
    return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="w-fit"
        onClick={() => setOpen(true)}
      >
        <KeyRound aria-hidden className="size-3.5" />
        {t('settings.hermes.addKey')}
      </Button>
    );
  }
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        action.mutate(
          { op: 'addKey', provider: provider.trim(), key: key.trim() },
          {
            onSuccess: () => {
              setKey('');
              setProvider('');
              setOpen(false);
            },
          },
        );
      }}
    >
      <Input
        list={listId}
        aria-label={t('settings.hermes.provider')}
        placeholder={t('settings.hermes.providerPlaceholder')}
        className="w-56 font-mono text-xs"
        value={provider}
        onChange={(e) => setProvider(e.target.value)}
      />
      <datalist id={listId}>
        {(providers.data ?? []).map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </datalist>
      <Input
        type="password"
        autoComplete="off"
        aria-label={t('settings.hermes.key')}
        placeholder={t('settings.aiProviders.pasteKey')}
        className="w-64 font-mono text-xs"
        value={key}
        onChange={(e) => setKey(e.target.value)}
      />
      <Button type="submit" size="sm" variant="outline" disabled={!valid || action.isPending}>
        {t('settings.aiProviders.save')}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
        {t('settings.hermes.cancel')}
      </Button>
      {action.error && (
        <p className="w-full text-xs text-destructive">{describeError(action.error)}</p>
      )}
    </form>
  );
}
