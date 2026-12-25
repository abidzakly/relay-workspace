import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { AlertTriangle, Check, ExternalLink, FilePlus2, RotateCcw, Wand2 } from 'lucide-react';
import {
  LogErrorScanner,
  runFailed,
  type LogErrorBlock,
  type LogFindingDraft,
} from '@relay/shared';
import { AiInfo } from '@/components/AiInfo';
import { Spinner } from '@/components/loading';
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/api';
import {
  readAutoRerun,
  saveAutoRerun,
  useHasBenchCard,
  useLogFindingDraft,
  useLogFix,
  useRerun,
  type BenchRef,
} from '@/lib/appLogApi';
import { useWorkspaces, useWsStatus } from '@/lib/cockpitApi';
import { sessionHref } from '@/lib/mrSessions';
import { useSessions, type SessionView } from '@/lib/sessionApi';
import { useTestBench } from '@/lib/testBenchApi';
import { cn } from '@/lib/utils';
import { FindingDialog } from '@/testBench/FindingDialog';

/**
 * Errors of an app run's log, as the terminal streams them (`@relay/shared` `logErrors`). `onOutput` goes to the
 * run's `Terminal`; `stopped` marks a Stop or Close by the user, whose end is then no failure.
 */
export function useLogScan(s: Pick<SessionView, 'state' | 'exitCode'>) {
  const scanner = useRef<LogErrorScanner | null>(null);
  scanner.current ??= new LogErrorScanner();
  const [blocks, setBlocks] = useState<LogErrorBlock[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [stoppedByUser, setStopped] = useState(false);
  const onOutput = useCallback((chunk: string) => {
    const sc = scanner.current!;
    if (!sc.feed(chunk)) return;
    setBlocks(sc.blocks);
    setFailure(sc.failure);
  }, []);
  const exited = s.state === 'exited';
  return {
    blocks,
    failure,
    onOutput,
    stopped: () => setStopped(true),
    failed: runFailed({ failure, exited, exitCode: s.exitCode, stoppedByUser }),
  };
}
export type LogScan = ReturnType<typeof useLogScan>;

/** The error blocks as the "errors only" list shows them. */
export const blocksText = (blocks: readonly LogErrorBlock[]): string =>
  blocks.map((b) => (b.count > 1 ? `${b.text}  (${b.count}×)` : b.text)).join('\n\n');

/** The branch the run is on: given by the Test Bench, else the run's workspace (repo + checked-out branch). */
function useBench(s: SessionView, given: BenchRef | null | undefined): BenchRef | null {
  const workspaces = useWorkspaces();
  const ws = (workspaces.data ?? []).find((w) => w.id === s.workspaceId);
  const status = useWsStatus(given === undefined && ws?.repoId ? ws.id : null);
  if (given !== undefined) return given;
  const branch = status.data?.branch;
  return ws?.repoId && branch ? { repo: ws.repoId, branch } : null;
}

/**
 * AI help under an app run's controls. A failed run: a banner with "Fix with AI" (the errors and the log to the
 * workspace's agent), then the agent's progress and "Run again" (on its own when the agent finishes, unless turned
 * off). Errors of an app that still runs: "Add as finding" (an AI draft to review) when the branch has a Test Bench
 * card, else "Fix with AI".
 */
export function LogAiHelp({
  s,
  scan,
  bench: given,
}: {
  s: SessionView;
  scan: LogScan;
  /** From the Test Bench: its branch. Omitted in the Cockpit: read from the run's workspace. */
  bench?: BenchRef | null;
}) {
  const { t } = useTranslation();
  const bench = useBench(s, given);
  const card = useHasBenchCard(bench).data?.card ?? false;
  const fix = useLogFix(s.id);
  const draft = useLogFindingDraft(s.id);
  const [dialog, setDialog] = useState<LogFindingDraft | null>(null);

  if (!scan.failed && scan.blocks.length === 0 && !fix.data) return null;

  if (scan.failed || fix.data) {
    return (
      <div
        role="status"
        className={cn(
          'grid gap-2 rounded-surface border p-3 text-sm',
          fix.data ? 'border-hairline bg-muted/40' : 'border-destructive/40 bg-destructive/5',
        )}
      >
        {fix.data ? (
          <AgentProgress run={s} agent={fix.data} />
        ) : (
          <>
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{t('testBench.logAi.failedTitle')}</p>
                {scan.failure && (
                  <p className="truncate font-mono text-2xs text-muted-foreground">
                    {scan.failure}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">{t('testBench.logAi.failedHint')}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={fix.isPending} onClick={() => fix.mutate(bench)}>
                {fix.isPending ? (
                  <Spinner className="size-3.5" aria-hidden />
                ) : (
                  <Wand2 className="size-3.5" aria-hidden />
                )}
                {t('testBench.logAi.fix')}
              </Button>
              {fix.error && (
                <span className="text-xs text-destructive">{describeError(fix.error)}</span>
              )}
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-muted-foreground">
        {t('testBench.logAi.errors', { count: scan.blocks.length })}
      </span>
      {card && bench ? (
        <>
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            disabled={draft.isPending}
            onClick={() => draft.mutate(bench, { onSuccess: setDialog })}
          >
            {draft.isPending ? (
              <Spinner className="size-3.5" aria-hidden />
            ) : (
              <FilePlus2 className="size-3.5" aria-hidden />
            )}
            {draft.isPending ? t('testBench.logAi.drafting') : t('testBench.logAi.addFinding')}
          </Button>
          <AiInfo feature="test-log-finding" />
        </>
      ) : (
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-xs"
          disabled={fix.isPending}
          onClick={() => fix.mutate(bench)}
        >
          {fix.isPending ? (
            <Spinner className="size-3.5" aria-hidden />
          ) : (
            <Wand2 className="size-3.5" aria-hidden />
          )}
          {t('testBench.logAi.fix')}
        </Button>
      )}
      {(draft.error ?? fix.error) && (
        <span className="text-destructive">{describeError(draft.error ?? fix.error)}</span>
      )}
      {dialog && bench && (
        <DraftDialog
          bench={bench}
          wsId={s.workspaceId}
          draft={dialog}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

/** The finding dialog, filled in with the AI draft. Reads the bench (its acceptance criteria) only once opened. */
function DraftDialog({
  bench,
  wsId,
  draft,
  onClose,
}: {
  bench: BenchRef;
  wsId: string;
  draft: LogFindingDraft;
  onClose: () => void;
}) {
  const st = useTestBench(bench.repo, bench.branch);
  if (!st.data) return null;
  return (
    <FindingDialog
      repo={bench.repo}
      branch={bench.branch}
      ac={st.data.body?.ac ?? []}
      open
      onOpenChange={(o) => !o && onClose()}
      editing={null}
      defaultAcKey={null}
      wsId={wsId}
      prefill={draft}
    />
  );
}

/**
 * After "Fix with AI": the agent's state, a link to it, and "Run again". With "Run again when the agent finishes" on,
 * the run starts again once the agent's turn ends without a question for you.
 */
function AgentProgress({
  run,
  agent,
}: {
  run: SessionView;
  agent: { workspaceId: string; sessionId: string };
}) {
  const { t } = useTranslation();
  const sessions = useSessions();
  const rerun = useRerun(run.id);
  const [auto, setAuto] = useState(readAutoRerun);
  const a = (sessions.data ?? []).find((x) => x.id === agent.sessionId);
  // The turn the prompt started: seen working first, so an idle state from before it does not count.
  const sawWorking = useRef(false);
  if (a && a.state !== 'exited' && !a.waiting) sawWorking.current = true;
  const finished =
    !!a && (a.state === 'exited' || (sawWorking.current && a.waiting && a.asking === false));
  const asking = !!a && sawWorking.current && a.waiting && a.asking !== false;
  const fired = useRef(false);
  useEffect(() => {
    if (!finished || !auto || fired.current) return;
    fired.current = true;
    rerun.mutate();
  }, [finished, auto]);

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {finished ? (
          <Check className="size-4 text-success" aria-hidden />
        ) : (
          <Spinner className="size-4" aria-hidden />
        )}
        <span className="font-medium">
          {finished
            ? t('testBench.logAi.agentDone')
            : asking
              ? t('testBench.logAi.agentAsks')
              : t('testBench.logAi.agentFixing')}
        </span>
        <Button size="sm" variant="ghost" className="ml-auto h-7 px-2 text-xs" asChild>
          <Link to={sessionHref({ id: agent.sessionId, workspaceId: agent.workspaceId })}>
            <ExternalLink className="size-3.5" aria-hidden /> {t('testBench.logAi.openAgent')}
          </Link>
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={auto}
            onChange={(e) => {
              setAuto(e.target.checked);
              saveAutoRerun(e.target.checked);
            }}
          />
          {t('testBench.logAi.autoRerun')}
        </label>
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-xs"
          disabled={rerun.isPending || rerun.isSuccess}
          onClick={() => rerun.mutate()}
        >
          {rerun.isPending ? (
            <Spinner className="size-3.5" aria-hidden />
          ) : (
            <RotateCcw className="size-3.5" aria-hidden />
          )}
          {rerun.isPending ? t('testBench.logAi.rerunning') : t('testBench.logAi.rerun')}
        </Button>
        {rerun.error && <span className="text-destructive">{describeError(rerun.error)}</span>}
      </div>
    </div>
  );
}
