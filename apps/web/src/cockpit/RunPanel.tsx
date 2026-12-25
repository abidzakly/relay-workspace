import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  GitBranch,
  Play,
  RefreshCw,
  Send,
  SquareTerminal,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SessionMrLink, WsRunResult } from '@relay/shared';
import { Spinner } from '@/components/loading';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { describeError } from '@/lib/api';
import { useWsRun, useWsStatus } from '@/lib/cockpitApi';
import { cn } from '@/lib/utils';
import { pushPlan } from './pushMode';

/** The agent gets at most this much of a run's output, from the end (where errors are). */
const AGENT_OUTPUT_MAX = 8_000;

/** A command put in the box from a chip under an agent reply; `n` changes on every click. */
export interface RunDraft {
  command: string;
  n: number;
  /** Run it at once (a suggested action, already confirmed when risky) instead of only filling the box. */
  run?: boolean;
}

/**
 * The run bar above the chat composer: the workspace's git state with one-click Push/Pull, and a box to run any shell
 * command there by hand (a push the agent could not do with the VPN off, a script it asked you to run).
 */
export function RunPanel({
  workspaceId,
  draft,
  onTellAgent,
  hidePush = false,
  mr,
}: {
  workspaceId: string;
  draft: RunDraft | null;
  /** The MR push card above owns the push: no second push button here. */
  hidePush?: boolean;
  /** The session's MR: a restack session's lease tip makes the push a lease push on that tip. */
  mr?: SessionMrLink | undefined;
  /** Unset when the session has ended: the output cannot go to the agent. */
  onTellAgent?: ((text: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const status = useWsStatus(workspaceId);
  const runner = useWsRun(workspaceId);
  const { confirm, confirmDialog } = useConfirm();
  const [command, setCommand] = useState('');
  const [result, setResult] = useState<WsRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(true);
  // The command box folds away until asked for, so the chat above keeps the room.
  const [boxOpen, setBoxOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const runButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!draft) return;
    setCommand(draft.command);
    if (draft.run) {
      run(draft.command);
      return;
    }
    setBoxOpen(true);
    // The box mounts on this render: focus once it is there.
    requestAnimationFrame(() => runButton.current?.focus());
  }, [draft]);

  const busy = runner.isPending;
  const run = (cmd: string) => {
    const c = cmd.trim();
    if (!c || busy) return;
    setError(null);
    runner.mutate(c, {
      onSuccess: (r) => {
        setResult(r);
        setOpen(true);
      },
      onError: (e) => setError(describeError(e)),
    });
  };

  const st = status.data;
  const plan = hidePush ? ({ mode: 'none' } as const) : pushPlan(st, mr);
  const push = async () => {
    if (plan.mode === 'none' || !st?.branch) return;
    if (plan.mode === 'force') {
      const ok = await confirm({
        title: t('cockpit.run.forceConfirmTitle', { branch: st.branch }),
        description: t('cockpit.mrPush.confirmBody', { count: plan.behind, ahead: plan.ahead }),
        confirmLabel: t('cockpit.run.force'),
      });
      if (!ok) return;
    }
    run(plan.command);
  };
  const failed = !!result && (result.timedOut || result.exitCode !== 0);
  const resultStatus = result
    ? result.timedOut
      ? t('cockpit.run.timedOut')
      : t('cockpit.run.exit', { code: result.exitCode })
    : '';

  return (
    <section
      aria-label={t('cockpit.run.label')}
      className="grid gap-1.5 rounded-xl border bg-muted/30 px-3 py-1.5 text-sm"
    >
      {confirmDialog}
      <div className="flex items-center gap-x-3">
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
          <GitBranch className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate font-mono">
            {st ? (st.branch ? st.branch : t('cockpit.run.detached')) : '…'}
          </span>
          {st && st.dirty.length > 0 && (
            <span>· {t('cockpit.run.dirty', { count: st.dirty.length })}</span>
          )}
        </span>
        <span className="ml-auto flex items-center gap-1.5">
          {plan.mode !== 'none' && (
            <Button
              size="sm"
              className={cn(
                'h-7 px-2.5 text-xs',
                plan.mode === 'force' && 'bg-warning text-background hover:bg-warning/90',
              )}
              disabled={busy}
              onClick={() => void push()}
            >
              <ArrowUp className="size-3.5" aria-hidden />
              {plan.mode === 'new'
                ? t('cockpit.run.pushNew')
                : plan.mode === 'force'
                  ? t('cockpit.run.force')
                  : t('cockpit.run.push', { count: plan.ahead })}
            </Button>
          )}
          {/* A diverged branch was rewritten here (a rebase): pulling would undo that, and --ff-only fails. */}
          {st && st.behind > 0 && st.ahead === 0 && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs"
              disabled={busy}
              onClick={() => run('git pull --ff-only')}
            >
              <ArrowDown className="size-3.5" aria-hidden />
              {t('cockpit.run.pull', { count: st.behind })}
            </Button>
          )}
          <Button
            size="icon"
            variant="ghost"
            className="size-7"
            aria-label={t('cockpit.run.refresh')}
            title={t('cockpit.run.refresh')}
            disabled={status.isFetching}
            onClick={() => void status.refetch()}
          >
            <RefreshCw
              className={cn('size-3.5', status.isFetching && 'animate-spin')}
              aria-hidden
            />
          </Button>
          <Button
            size="icon"
            variant={boxOpen ? 'secondary' : 'ghost'}
            className="size-7"
            aria-label={t('cockpit.run.toggle')}
            title={t('cockpit.run.toggle')}
            aria-expanded={boxOpen}
            onClick={() => {
              const next = !boxOpen;
              setBoxOpen(next);
              if (next) requestAnimationFrame(() => input.current?.focus());
            }}
          >
            <SquareTerminal className="size-3.5" aria-hidden />
          </Button>
        </span>
      </div>

      {(boxOpen || !!result) && (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(command);
          }}
        >
          <span className="font-mono text-xs text-muted-foreground" aria-hidden>
            $
          </span>
          <Input
            ref={input}
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            placeholder={t('cockpit.run.placeholder')}
            aria-label={t('cockpit.run.command')}
            className="h-8 font-mono text-xs"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
          />
          <Button
            ref={runButton}
            type="submit"
            size="sm"
            variant="outline"
            className="h-8 shrink-0"
            disabled={busy || !command.trim()}
            aria-busy={busy}
          >
            {busy ? (
              <Spinner className="size-3.5" aria-hidden />
            ) : (
              <Play className="size-3.5" aria-hidden />
            )}
            {busy ? t('cockpit.run.running') : t('cockpit.run.run')}
          </Button>
        </form>
      )}

      {error && <p className="text-xs text-destructive">{error}</p>}

      {result && (
        <div className="grid gap-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <button
              type="button"
              className="flex min-w-0 items-center gap-1 rounded text-left hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              aria-expanded={open}
              aria-label={open ? t('cockpit.run.hide') : t('cockpit.run.show')}
              onClick={() => setOpen((o) => !o)}
            >
              <ChevronRight
                className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-90')}
                aria-hidden
              />
              <code className="truncate font-mono">{result.command}</code>
            </button>
            <span className={cn(failed ? 'text-destructive' : 'text-muted-foreground')}>
              {resultStatus} · {t('cockpit.run.seconds', { s: (result.ms / 1000).toFixed(1) })}
            </span>
            <span className="ml-auto flex items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                disabled={busy}
                onClick={() => run(result.command)}
              >
                <RefreshCw className="size-3.5" aria-hidden /> {t('cockpit.run.again')}
              </Button>
              {onTellAgent && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() =>
                    onTellAgent(
                      t('cockpit.run.agentMessage', {
                        command: result.command,
                        status: resultStatus,
                        output: result.output.trim().slice(-AGENT_OUTPUT_MAX) || '(none)',
                      }),
                    )
                  }
                >
                  <Send className="size-3.5" aria-hidden /> {t('cockpit.run.tellAgent')}
                </Button>
              )}
              <Button
                size="icon"
                variant="ghost"
                className="size-7"
                aria-label={t('cockpit.run.dismiss')}
                title={t('cockpit.run.dismiss')}
                onClick={() => {
                  setResult(null);
                  setBoxOpen(false);
                }}
              >
                <X className="size-3.5" aria-hidden />
              </Button>
            </span>
          </div>
          {open && (
            <pre
              className={cn(
                'max-h-48 overflow-auto rounded-lg bg-muted p-2.5 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]',
                failed && 'text-destructive',
              )}
            >
              {result.output.trim() || t('cockpit.run.noOutput')}
              {result.truncated && `\n\n${t('cockpit.run.truncated')}`}
            </pre>
          )}
        </div>
      )}
    </section>
  );
}
