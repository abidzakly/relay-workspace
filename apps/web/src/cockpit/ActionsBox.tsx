import {
  ArrowRight,
  Bug,
  ChevronRight,
  CircleSlash,
  Clock,
  ExternalLink,
  FileText,
  MessageSquare,
  Pencil,
  Play,
  X,
} from 'lucide-react';
import { useMemo, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import {
  builtinIntent,
  isRiskyCommand,
  parseRelayActions,
  splitAttachmentPaths,
  type RelayAction,
} from '@relay/shared';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { describeError } from '@/lib/api';
import { useWsStatus } from '@/lib/cockpitApi';
import type { ComposerMode } from '@/lib/chatApi';
import { useActionQueue, type SessionView } from '@/lib/sessionApi';
import { cn } from '@/lib/utils';
import { useActionDraft } from './actionDraft';
import { needsAllow } from './actionsAllow';
import { useAllowConfirm } from './AllowActionDialog';
import { BenchFindingAction, type BenchAction } from './BenchFindingAction';
import { MrPushStep } from './MrPushStep';
import { NextSteps, nextStepsOf } from './NextSteps';
import { pushPlan } from './pushMode';

/** The conversation items the box reads: only the kinds matter. */
type Item = { kind: string; text?: string };

/**
 * The one place for what to do next, above the reply box: Relay's own steps first (Review, Test it, Push), then the
 * actions the agent suggested in its last reply (` ```relay-actions `). While the agent works they stay, faded: pages,
 * links and files still open, replies and commands go into the session's queue and run when the turn ends.
 */
export function ActionsBox({
  s,
  wsId,
  repoId,
  items,
  working,
  deciding,
  exited,
  replyCard,
  canRun,
  mode,
  onSend,
  onAllowAndSend,
  onRun,
  onTellAgent,
}: {
  s: SessionView;
  wsId: string | null;
  repoId: string | null;
  items: readonly Item[];
  working: boolean;
  /** A question card waits for an answer: it is the next step, so the agent's actions hide. */
  deciding: boolean;
  exited: boolean;
  /** The last reply's thread-reply card pushes by itself. */
  replyCard: boolean;
  /** The run bar is on screen: commands and files can be used. */
  canRun: boolean;
  /** The composer's mode: in Chat, a reply that asks for a change switches to Allow everything first. */
  mode: ComposerMode;
  onSend: (text: string) => void;
  /** Switches to Allow everything, then sends the text. */
  onAllowAndSend: (text: string) => void;
  /** Runs a command in the run bar (already confirmed when risky). */
  onRun: (command: string) => void;
  onTellAgent?: ((text: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { confirm, confirmDialog } = useConfirm();
  const { allow, allowDialog } = useAllowConfirm(s.id);
  const queue = useActionQueue(s.id);
  const status = useWsStatus(canRun ? wsId : null);
  const [error, setError] = useState<string | null>(null);
  const [outputOpen, setOutputOpen] = useState(false);
  /** A Test Bench change the agent proposed, open for the user to apply. */
  const [benchAct, setBenchAct] = useState<BenchAction | null>(null);
  // Files attached in this chat: a proposed finding may take its images from them.
  const chatPaths = useMemo(
    () =>
      items.flatMap((it) =>
        it.kind === 'user' && it.text ? splitAttachmentPaths(it.text).paths : [],
      ),
    [items],
  );

  // The latest finished reply: while the agent works, the one before its current turn.
  const actions = useMemo(() => {
    const lastUser = items.findLastIndex((it) => it.kind === 'user');
    const lastText = items.findLastIndex(
      (it, i) => it.kind === 'text' && (!working || i < lastUser),
    );
    const text = lastText >= 0 ? (items[lastText]!.text ?? '') : '';
    return parseRelayActions(text).actions;
  }, [items, working]);

  const st = status.data;
  const steps = nextStepsOf(s, wsId, repoId, st);
  const shown = {
    push: pushPlan(st, s.mr).mode !== 'none',
    pull: !!st && st.behind > 0 && st.ahead === 0,
    review: steps.review,
    test: !!steps.bench,
  };
  const visible =
    exited || deciding
      ? []
      : actions.filter((a) => {
          if (!canRun && (a.kind === 'run' || a.kind === 'file')) return false;
          // Only a session tied to a Test Bench may propose changes to it.
          if ((a.kind === 'finding-add' || a.kind === 'finding-close') && !s.bench) return false;
          const intent = builtinIntent(a);
          return !intent || !shown[intent];
        });

  const q = s.actionQueue;
  const head = q?.items[0];

  const fail = (e: unknown) => setError(describeError(e));
  const enqueue = (kind: 'reply' | 'run', label: string, body: string, allowFirst = false) => {
    setError(null);
    queue.add.mutate(
      { kind, label, body, ...(allowFirst ? { mode: 'acceptEdits' as const } : {}) },
      { onError: fail },
    );
  };

  const act = async (a: RelayAction, e: MouseEvent) => {
    setError(null);
    switch (a.kind) {
      case 'reply': {
        if (e.shiftKey) {
          useActionDraft.getState().push(s.id, a.text);
          return;
        }
        // Chat mode would refuse the change it asks for: Allow everything first (queued: when it is sent).
        const allowFirst = needsAllow(a, mode);
        if (allowFirst && !(await allow(a.label))) return;
        if (working) enqueue('reply', a.label, a.text, allowFirst);
        else if (allowFirst) onAllowAndSend(a.text);
        else onSend(a.text);
        return;
      }
      case 'run':
        if (working) {
          enqueue('run', a.label, a.command);
          return;
        }
        if (isRiskyCommand(a.command)) {
          const ok = await confirm({
            title: t('cockpit.actions.confirmTitle'),
            description: <code className="font-mono text-xs break-all">{a.command}</code>,
            confirmLabel: t('cockpit.actions.confirmRun'),
          });
          if (!ok) return;
        }
        onRun(a.command);
        return;
      case 'page':
        void navigate(a.path);
        return;
      case 'link':
        window.open(a.url, '_blank', 'noopener,noreferrer');
        return;
      case 'file':
        if (!wsId) return;
        void navigate(
          `/cockpit?ws=${encodeURIComponent(wsId)}&session=${encodeURIComponent(s.id)}&tab=files&file=${encodeURIComponent(a.path)}`,
        );
        return;
      case 'finding-add':
      case 'finding-close':
        setBenchAct(a);
    }
  };

  const runQueued = async () => {
    if (!head) return;
    if (head.risky) {
      const ok = await confirm({
        title: t('cockpit.actions.confirmTitle'),
        description: <code className="font-mono text-xs break-all">{head.body}</code>,
        confirmLabel: t('cockpit.actions.confirmRun'),
      });
      if (!ok) return;
    }
    setError(null);
    queue.run.mutate(undefined, { onError: fail });
  };

  const builtins = !exited;
  const hasQueue = !!q && (q.items.length > 0 || !!q.last);
  const failedLast = !!q?.last && q.last.exitCode !== 0;

  return (
    <>
      {confirmDialog}
      {allowDialog}
      {benchAct && s.bench && (
        <BenchFindingAction
          sessionId={s.id}
          bench={s.bench}
          wsId={wsId}
          action={benchAct}
          chatPaths={chatPaths}
          onClose={() => setBenchAct(null)}
        />
      )}
      {builtins && (
        <>
          <NextSteps s={s} wsId={wsId} repoId={repoId} />
          <MrPushStep s={s} wsId={wsId} hidden={replyCard} onTellAgent={onTellAgent} />
        </>
      )}
      {(visible.length > 0 || hasQueue) && (
        <section aria-label={t('cockpit.actions.label')} className="grid gap-1.5">
          {visible.length > 0 && (
            <div className={cn('grid gap-1', working && 'opacity-60')}>
              {working && (
                <p className="text-2xs text-muted-foreground">{t('cockpit.actions.previous')}</p>
              )}
              <div className="flex flex-wrap gap-1.5">
                {visible.map((a) => (
                  <ActionChip
                    key={a.label}
                    action={a}
                    queues={working && (a.kind === 'reply' || a.kind === 'run')}
                    onClick={(e) => void act(a, e)}
                    onEdit={
                      a.kind === 'reply'
                        ? () => useActionDraft.getState().push(s.id, a.text)
                        : undefined
                    }
                  />
                ))}
              </div>
            </div>
          )}

          {q && q.items.length > 0 && (
            <div className="grid gap-1 rounded-xl border border-dashed px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-muted-foreground">{t('cockpit.actions.queued')}</span>
                {q.items.map((i) => (
                  <span
                    key={i.id}
                    className="flex max-w-full items-center gap-1 rounded-full border bg-muted/40 py-0.5 pr-1 pl-2"
                    title={i.body}
                  >
                    <Clock className="size-3 shrink-0" aria-hidden />
                    <span className="truncate">{i.label}</span>
                    <button
                      type="button"
                      aria-label={t('cockpit.actions.cancel', { label: i.label })}
                      title={t('cockpit.actions.cancel', { label: i.label })}
                      className="rounded-full p-0.5 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      onClick={() => queue.cancel.mutate(i.id, { onError: fail })}
                    >
                      <X className="size-3" aria-hidden />
                    </button>
                  </span>
                ))}
              </div>
              {q.held && head && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 text-muted-foreground">
                    {t(`cockpit.actions.held.${q.held}`, { label: head.label })}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-xs"
                    disabled={working || queue.run.isPending}
                    onClick={() => void runQueued()}
                  >
                    <Play className="size-3.5" aria-hidden />
                    {t('cockpit.actions.runQueued', { count: q.items.length })}
                  </Button>
                </div>
              )}
            </div>
          )}

          {q?.last && (
            <div className="grid gap-1 text-xs">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-1 text-left text-muted-foreground hover:text-foreground"
                  aria-expanded={outputOpen}
                  onClick={() => setOutputOpen((o) => !o)}
                >
                  <ChevronRight
                    className={cn(
                      'size-3.5 shrink-0 transition-transform',
                      outputOpen && 'rotate-90',
                    )}
                    aria-hidden
                  />
                  <span className="truncate">
                    {t('cockpit.actions.ran')} <code className="font-mono">{q.last.command}</code>
                  </span>
                </button>
                <span className={cn(failedLast ? 'text-destructive' : 'text-muted-foreground')}>
                  {q.last.exitCode === null
                    ? t('cockpit.run.timedOut')
                    : t('cockpit.run.exit', { code: q.last.exitCode })}
                </span>
                <button
                  type="button"
                  aria-label={t('cockpit.actions.dismiss')}
                  title={t('cockpit.actions.dismiss')}
                  className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                  onClick={() => queue.clearResult.mutate(undefined, { onError: fail })}
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              </div>
              {outputOpen && (
                <pre
                  className={cn(
                    'max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono text-2xs whitespace-pre-wrap',
                    failedLast && 'text-destructive',
                  )}
                >
                  {q.last.output || t('cockpit.run.noOutput')}
                </pre>
              )}
            </div>
          )}
          {error && <p className="text-xs text-destructive">{error}</p>}
        </section>
      )}
    </>
  );
}

function ActionChip({
  action: a,
  queues,
  onClick,
  onEdit,
}: {
  action: RelayAction;
  /** A click queues it (the agent works). */
  queues: boolean;
  onClick: (e: MouseEvent) => void;
  onEdit?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const risky = a.kind === 'run' && isRiskyCommand(a.command);
  const Icon = queues
    ? Clock
    : a.kind === 'reply'
      ? MessageSquare
      : a.kind === 'run'
        ? Play
        : a.kind === 'link'
          ? ExternalLink
          : a.kind === 'file'
            ? FileText
            : a.kind === 'finding-add'
              ? Bug
              : a.kind === 'finding-close'
                ? CircleSlash
                : ArrowRight;
  const detail =
    a.kind === 'reply'
      ? t('cockpit.actions.hint.reply', { text: a.text })
      : a.kind === 'run'
        ? t('cockpit.actions.hint.run', { command: a.command })
        : a.kind === 'link'
          ? a.url
          : a.kind === 'finding-add'
            ? t('cockpit.benchFinding.hintAdd', { title: a.title })
            : a.kind === 'finding-close'
              ? t('cockpit.benchFinding.hintClose', {
                  status: t(`testBench.status.${a.status}`),
                  reason: a.reason,
                })
              : a.path;
  const title = queues ? `${t('cockpit.actions.queueHint')}\n${detail}` : detail;
  return (
    <span className="flex max-w-full items-stretch">
      <button
        type="button"
        title={title}
        onClick={onClick}
        className={cn(
          'flex max-w-full items-center gap-1.5 border bg-background px-2.5 py-1 text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          onEdit ? 'rounded-l-full' : 'rounded-full',
          risky && 'border-warning/60',
        )}
      >
        <Icon
          className={cn('size-3.5 shrink-0', risky ? 'text-warning' : 'text-muted-foreground')}
          aria-hidden
        />
        <span className="truncate">{a.label}</span>
      </button>
      {onEdit && (
        <button
          type="button"
          aria-label={t('cockpit.actions.edit', { label: a.label })}
          title={t('cockpit.actions.edit', { label: a.label })}
          onClick={onEdit}
          className="flex items-center rounded-r-full border border-l-0 bg-background px-1.5 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Pencil className="size-3" aria-hidden />
        </button>
      )}
    </span>
  );
}
