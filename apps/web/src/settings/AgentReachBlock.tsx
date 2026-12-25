import { Download, Link2, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/loading';
import { useAgentReach, useInstallAgentReach } from '@/lib/chatApi';
import { ErrorAlert } from './SectionCard';

/**
 * Settings → Workspaces → Link reading: Agent Reach on this computer. When it is installed, Claude chats read pasted
 * links with it (X, Reddit, YouTube, GitHub…). Install / update runs only on this click.
 */
export function AgentReachBlock() {
  const { t } = useTranslation();
  const status = useAgentReach();
  const install = useInstallAgentReach();
  const s = status.data;
  if (status.error && !s) return null;
  const busy = install.isPending || s?.installing;
  return (
    <section className="mt-6 grid gap-3 border-t border-hairline pt-5">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Link2 className="size-4" aria-hidden /> {t('settings.agentReach.title')}
      </h3>
      <p className="text-sm text-muted-foreground">{t('settings.agentReach.description')}</p>
      {!s ? (
        <Spinner className="size-4" />
      ) : (
        <div className="grid gap-2">
          <p className="text-sm">
            {s.installed
              ? t('settings.agentReach.installed', { version: s.version ?? '?' })
              : t('settings.agentReach.missing')}
          </p>
          {s.installed && s.channels.length > 0 && (
            <p className="text-2xs text-muted-foreground">
              {t('settings.agentReach.channels', {
                list: s.channels.map((c) => c.name).join(', '),
              })}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant={s.installed ? 'secondary' : 'default'}
              disabled={busy}
              onClick={() => install.mutate()}
            >
              {busy ? (
                <Spinner className="size-4" />
              ) : s.installed ? (
                <RefreshCw className="size-4" aria-hidden />
              ) : (
                <Download className="size-4" aria-hidden />
              )}
              {busy
                ? t('settings.agentReach.working')
                : s.installed
                  ? t('settings.agentReach.update')
                  : t('settings.agentReach.install')}
            </Button>
          </div>
          <p className="text-2xs text-muted-foreground">{t('settings.agentReach.loginNote')}</p>
          {install.data && (
            <details className="text-2xs">
              <summary className="cursor-pointer text-muted-foreground">
                {install.data.ok ? t('settings.agentReach.done') : t('settings.agentReach.failed')}
              </summary>
              <pre className="mt-1 max-h-64 overflow-auto rounded-lg bg-muted p-2 font-mono whitespace-pre-wrap">
                {install.data.log}
              </pre>
            </details>
          )}
        </div>
      )}
      <ErrorAlert error={install.error} />
    </section>
  );
}
