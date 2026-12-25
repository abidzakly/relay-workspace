import { DialogAgentSwitch } from '@/components/agent/DialogAgentSwitch';
import { Composer, type Person } from '@/components/composer/Composer';
import { useEffect, useId, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { agentModelLabel, type AgentKind, type Discussion } from '@relay/shared';
import { useAgentPicker } from '@/lib/agentPicker';
import { ApiError } from '@/lib/api';
import { useWorkspaces } from '@/lib/cockpitApi';
import { sessionHref, sessionStateLabel, useMrSessions } from '@/lib/mrSessions';
import { useSettings } from '@/lib/settingsApi';
import { useThreadsAgent } from '@/lib/workflowApi';
import { DirtyTreePanel } from '@/cockpit/DirtyTreePanel';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';

const firstLine = (s: string): string =>
  s
    .split('\n')
    .find((l) => l.trim())
    ?.trim() ?? '';

/**
 * "Fix all with agent" on MR Detail: the unresolved threads I pick go to ONE agent session on the MR's branch. The agent
 * summarizes them, grills me on the open decisions (on by default, Settings > AI > Agent sessions), plans one fix,
 * commits it without pushing, and drafts a reply per thread. The server re-reads every thread from GitLab.
 */
export function FixThreadsDialog({
  repo,
  iid,
  branch,
  threads,
  people = [],
  preselected,
  open,
  onClose,
}: {
  repo: string;
  iid: number;
  branch: string;
  /** The MR's unresolved threads. */
  threads: readonly Discussion[];
  /** People `@` suggests in the notes, as in the MR's comment box. */
  people?: readonly Person[];
  /** Opened from a suggestion ("Fix all N threads now"): only these start picked. Unset = every thread. */
  preselected?: readonly string[] | null | undefined;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const start = useThreadsAgent();
  const settings = useSettings();
  const workspaces = useWorkspaces();
  const ws = workspaces.data?.find((w) => w.repoId === repo && w.kind === 'repo') ?? null;
  const mrSession = useMrSessions(repo, iid)[0];
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [grill, setGrill] = useState(true);
  const [fresh, setFresh] = useState(false);
  const [agentPick, setAgentPick] = useState<AgentKind | null>(null);
  const [modelPick, setModelPick] = useState<string | null>(null);
  const { agent, model, models, agents, cfg } = useAgentPicker(agentPick, modelPick);
  const grillDefault = settings.data?.reviewThreads.grillFirst ?? true;
  const notesId = useId();

  // Each opening (only that, not later refetches) starts with every thread picked and the grill default from Settings.
  useEffect(() => {
    if (!open) return;
    setPicked(
      new Set(
        preselected?.length
          ? threads.filter((x) => preselected.includes(x.id)).map((x) => x.id)
          : threads.map((x) => x.id),
      ),
    );
    setGrill(grillDefault);
    start.reset();
  }, [open]);

  const busy = start.isPending;
  const treeDirty = start.error instanceof ApiError && start.error.code === 'ws_dirty';
  const ids = threads.filter((x) => picked.has(x.id)).map((x) => x.id);

  const toggle = (id: string, on: boolean) =>
    setPicked((p) => {
      const next = new Set(p);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  // Kept for the retry after a dirty tree is cleared: it resends the same notes.
  const notesRef = useRef('');
  const doneRef = useRef<(() => void) | undefined>(undefined);

  const go = (notes: string, done?: () => void) => {
    notesRef.current = notes;
    doneRef.current = done;
    start.mutate(
      {
        repoId: repo,
        iid,
        discussionIds: ids,
        grill,
        agent,
        model,
        ...(fresh ? { newSession: true } : {}),
        ...(notes ? { notes } : {}),
      },
      {
        onSuccess: (r) => {
          done?.();
          onClose();
          void navigate(
            sessionHref({ id: r.sessionId, workspaceId: r.workspaceId }, `${pathname}${search}`),
          );
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('mrDetail.fixThreads.title')}</DialogTitle>
          <DialogDescription>
            <Trans
              i18nKey="mrDetail.fixThreads.description"
              values={{ branch }}
              components={[<span className="font-mono text-xs [overflow-wrap:anywhere]" />]}
            />
          </DialogDescription>
        </DialogHeader>

        {workspaces.isSuccess && !ws ? (
          <p className="text-sm text-muted-foreground">{t('mrDetail.fixThreads.noWorkspace')}</p>
        ) : (
          <div className="grid gap-4">
            <section className="grid gap-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-medium text-muted-foreground">
                  {t('mrDetail.fixThreads.threads')}
                </h3>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    setPicked(
                      ids.length === threads.length ? new Set() : new Set(threads.map((x) => x.id)),
                    )
                  }
                >
                  {ids.length === threads.length
                    ? t('mrDetail.fixThreads.selectNone')
                    : t('mrDetail.fixThreads.selectAll')}
                </Button>
              </div>
              <ul className="grid max-h-72 gap-1 overflow-y-auto rounded-surface border border-hairline p-1">
                {threads.map((x) => {
                  const first = x.notes[0];
                  const where = x.code
                    ? `${x.code.path}${(x.code.newLine ?? x.code.oldLine) ? `:${x.code.newLine ?? x.code.oldLine}` : ''}`
                    : t('mrDetail.fixThreads.general');
                  return (
                    <li key={x.id}>
                      <label className="flex cursor-pointer items-start gap-3 rounded-control p-2 text-sm hover:bg-accent">
                        <Switch
                          className="mt-0.5"
                          checked={picked.has(x.id)}
                          disabled={busy}
                          onCheckedChange={(on) => toggle(x.id, on)}
                        />
                        <span className="grid min-w-0 gap-0.5">
                          <span className="truncate">{firstLine(first?.body ?? '')}</span>
                          <span className="truncate text-xs text-muted-foreground">
                            @{first?.author ?? '?'} ·{' '}
                            <span className="font-mono [overflow-wrap:anywhere]">{where}</span>
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </section>

            <label className="flex cursor-pointer items-start gap-3 text-sm">
              <Switch
                className="mt-0.5"
                checked={grill}
                disabled={busy}
                onCheckedChange={setGrill}
                aria-describedby="fix-threads-grill-hint"
              />
              <span className="grid gap-0.5">
                <span className="font-medium">{t('mrDetail.fixThreads.grill')}</span>
                <span id="fix-threads-grill-hint" className="text-xs text-muted-foreground">
                  {t('mrDetail.fixThreads.grillHint')}
                </span>
              </span>
            </label>

            <div className="grid gap-2 sm:grid-cols-2">
              <label className="grid gap-1 text-xs text-muted-foreground">
                {t('mrDetail.fixThreads.agent')}
                <DialogAgentSwitch
                  surface="threadAgent"
                  value={agent}
                  kinds={agents}
                  onChange={(k) => {
                    setAgentPick(k);
                    setModelPick(null);
                  }}
                />
              </label>
              <label className="grid gap-1 text-xs text-muted-foreground">
                {t('mrDetail.fixThreads.model')}
                <Select
                  value={model}
                  disabled={busy}
                  title={
                    agent === 'claude' && cfg && model === cfg.planModel && cfg.execModel !== model
                      ? t('mrCreate.revise.modelTitle', {
                          exec: cfg.execModel,
                          effort: cfg.execEffort,
                        })
                      : undefined
                  }
                  onChange={(e) => setModelPick(e.target.value)}
                >
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                  {!models.some((m) => m.id === model) && (
                    <option value={model}>{agentModelLabel(model)}</option>
                  )}
                </Select>
              </label>
            </div>

            {mrSession && (
              <label className="flex cursor-pointer flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <Switch checked={fresh} disabled={busy} onCheckedChange={setFresh} />
                <span>{t('mrDetail.fixThreads.newSession')}</span>
                {!fresh && (
                  <span>
                    {t('mrDetail.fixThreads.continues', { state: sessionStateLabel(mrSession) })}
                  </span>
                )}
              </label>
            )}

            {treeDirty && ws && (
              <DirtyTreePanel
                workspaceId={ws.id}
                disabled={busy}
                onCleared={() => go(notesRef.current, doneRef.current)}
              />
            )}

            <section className="grid gap-2">
              <div className="grid gap-0.5">
                <h3 id={notesId} className="text-xs font-medium text-muted-foreground">
                  {t('mrDetail.fixThreads.notesLabel')}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {t('mrDetail.fixThreads.notesHint')}
                </p>
              </div>
              <div role="group" aria-labelledby={notesId}>
                <Composer
                  repo={repo}
                  iid={iid}
                  people={people}
                  fileInsert="path"
                  allowEmpty
                  sendDisabled={ids.length === 0}
                  placeholder={t('mrDetail.fixThreads.notesPlaceholder')}
                  submitLabel={t('mrDetail.fixThreads.start', { count: ids.length })}
                  pending={busy}
                  error={treeDirty ? null : start.error}
                  onSubmit={(body, done) => go(body, done)}
                  onCancel={onClose}
                />
              </div>
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
