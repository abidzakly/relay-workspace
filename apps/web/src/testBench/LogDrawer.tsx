import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ExternalLink, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { isConversationKind } from '@relay/shared';
import { Button } from '@/components/ui/button';
import { useSessions, type SessionView } from '@/lib/sessionApi';
import { useAiRunSession } from '@/lib/testBenchApi';
import { cn } from '@/lib/utils';
import { AgentView } from '@/cockpit/AgentView';
import { ConversationView } from '@/cockpit/ConversationView';
import { RunSession } from '@/cockpit/RunView';
import { useRunWorkspace } from './useRunWorkspace';
import { WebSessionLog } from './WebSessionLog';

export type LogTab = 'agent' | 'app';

const latest = (list: SessionView[]) =>
  list.find((s) => s.state !== 'exited') ?? list.at(-1) ?? null;

/**
 * The agent's reasoning and the app's `flutter run` log, inside the Test Bench page: you read them next to the phone
 * mirror and the AC list instead of leaving for the Cockpit. Same session views as the Cockpit tabs.
 */
export function LogDrawer({
  repo,
  branch,
  runId,
  tab,
  onTab,
  onClose,
}: {
  repo: string;
  branch: string;
  /** The latest AI run, whose session is the agent shown. */
  runId: string | null;
  tab: LogTab | null;
  onTab: (t: LogTab) => void;
  onClose: () => void;
}) {
  // The workspace the run strips run in (the worktree that has the branch), not just any workspace of the repo.
  const { t } = useTranslation();
  const { workspaces, ws } = useRunWorkspace(repo, branch);
  const sessions = useSessions();
  const ai = useAiRunSession(tab ? runId : null);
  const all = sessions.data ?? [];
  const inWs = all.filter((s) => s.workspaceId === ws?.id);
  const repoWs = new Set((workspaces.data ?? []).filter((w) => w.repoId === repo).map((w) => w.id));
  const isApp = (s: SessionView) => s.kind === 'flutter' || s.kind === 'web';
  // The run's own session while it is live; afterwards (the run is gone server-side) the workspace's last agent.
  const agent =
    inWs.find((s) => s.id === ai.data?.sessionId) ??
    latest(inWs.filter((s) => isConversationKind(s.kind)));
  // The AI run's app, else the branch workspace's, else one in another workspace of the repo (the run went there).
  const app =
    all.find((s) => s.id === ai.data?.flutterSessionId) ??
    latest(inWs.filter(isApp)) ??
    latest(all.filter((s) => isApp(s) && repoWs.has(s.workspaceId)));
  const shown = tab === 'app' ? app : agent;
  const cockpitWs = shown?.workspaceId ?? ws?.id;
  const cockpit = cockpitWs
    ? `/cockpit?ws=${encodeURIComponent(cockpitWs)}${
        tab === 'app'
          ? `&tab=${app?.kind === 'web' ? 'terminal' : 'run'}${app ? `&session=${app.id}` : ''}`
          : `&tab=agent${agent ? `&session=${agent.id}` : ''}`
      }`
    : '/cockpit';

  return (
    <DialogPrimitive.Root open={tab !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-scrim/45 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        {/* A side drawer, so it slides in whole like the other drawers (no centred settle: its blur and scale let
            the lazily mounted log paint before the panel). */}
        <DialogPrimitive.Content
          className={cn(
            'fixed inset-y-0 right-0 z-[60] flex w-full max-w-3xl flex-col gap-2 bg-popover p-3 pt-4 outline-none sm:p-4',
            'border-l border-hairline shadow-[-12px_0_32px_-16px_rgb(0_0_0/0.18)]',
            'data-[state=open]:animate-in data-[state=open]:slide-in-from-right data-[state=open]:duration-300 data-[state=open]:ease-out',
            'data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=closed]:duration-200',
            'motion-reduce:data-[state=open]:slide-in-from-right-0 motion-reduce:data-[state=open]:fade-in-0 motion-reduce:data-[state=closed]:slide-out-to-right-0 motion-reduce:data-[state=closed]:fade-out-0',
          )}
        >
          <div className="flex items-center gap-2 pr-8">
            <DialogPrimitive.Title className="sr-only">
              {t('testBench.logDrawer.title')}
            </DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">
              {t('testBench.logDrawer.description')}
            </DialogPrimitive.Description>
            <div
              role="tablist"
              aria-label={t('testBench.logDrawer.tabs')}
              className="flex gap-1 rounded-control bg-muted p-0.5"
            >
              {(['agent', 'app'] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => onTab(id)}
                  className={cn(
                    'rounded-control px-3 py-1 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    tab === id ? 'bg-background shadow-rest' : 'text-muted-foreground',
                  )}
                >
                  {t(`testBench.logDrawer.${id}`)}
                </button>
              ))}
            </div>
            <Button size="sm" variant="ghost" className="ml-auto h-7 px-2 text-xs" asChild>
              <Link to={cockpit}>
                <ExternalLink className="size-3.5" /> {t('testBench.logDrawer.openInCockpit')}
              </Link>
            </Button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
            {tab === 'agent' ? (
              agent ? (
                isConversationKind(agent.kind) ? (
                  <ConversationView key={agent.id} s={agent} />
                ) : (
                  <AgentView key={agent.id} s={agent} />
                )
              ) : (
                <Empty>{t('testBench.logDrawer.noAgent')}</Empty>
              )
            ) : app ? (
              app.kind === 'web' ? (
                <WebSessionLog key={app.id} s={app} bench={{ repo, branch }} />
              ) : (
                <RunSession key={app.id} s={app} bench={{ repo, branch }} />
              )
            ) : (
              <Empty>{t('testBench.logDrawer.noApp')}</Empty>
            )}
          </div>
          <DialogPrimitive.Close className="absolute top-4 right-4 rounded-full p-1 opacity-70 tactile hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <X className="size-4" />
            <span className="sr-only">{t('testBench.logDrawer.close')}</span>
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function Empty({ children }: { children: string }) {
  return (
    <div className="grid flex-1 place-items-center rounded-surface border border-dashed p-8 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}
