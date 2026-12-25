import { isConversationKind } from '@relay/shared';
import { Layers, Smartphone, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { lazy, Suspense, useRef } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import type { TerminalHandle } from '@/components/term/Terminal';
import { describeError } from '@/lib/api';
import { deckPath } from '@/lib/deckApi';
import { sendPrompt, useKillSession, type SessionView } from '@/lib/sessionApi';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { useCoarsePointer } from '@/workspace/useMedia';
import { Composer } from './Composer';
import { FinishBurst, MoodCrystal, MoodLine, terminalMood } from './TerminalChrome';
import { ExtraKeys } from './ExtraKeys';
import { BenchBackLink } from './BenchBackLink';
import { CreateMrChip } from './CreateMrChip';
import { MrBackLink } from './MrBackLink';
import { Spinner } from '@/components/loading';

const Terminal = lazy(() => import('@/components/term/Terminal'));

/**
 * One session (agent or shell) full height: the real CLI in xterm, a turn-done banner ("Agent finished, N files
 * changed → Review"), quick chips + composer, and the extra-key bar on touch devices.
 */
export function AgentView({
  s,
  returnTo,
  onOutput,
  onStop,
}: {
  s: SessionView;
  returnTo?: string | null;
  /** A web dev server's log help (`LogAiHelp`) reads the output and learns of a Stop. */
  onOutput?: (data: string) => void;
  onStop?: () => void;
}) {
  const term = useRef<TerminalHandle>(null);
  const kill = useKillSession();
  const touch = useCoarsePointer();
  const agent = isConversationKind(s.kind);
  const turn = s.turn;
  const exited = s.state === 'exited';
  const mood = terminalMood(s);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex min-w-0 items-center gap-2 rounded-t-surface border-b border-border/60 px-1 pb-2">
        <MoodCrystal mood={mood} />
        <MoodLine
          mood={mood}
          detail={exited ? `${s.title} · exit ${s.exitCode ?? '?'}` : s.title}
        />
        <MrBackLink s={s} />
        <CreateMrChip s={s} />
        <BenchBackLink to={returnTo} />
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto h-7 shrink-0 px-2"
          onClick={() => {
            onStop?.();
            kill.mutate(s.id);
          }}
          disabled={kill.isPending}
          aria-busy={kill.isPending}
          aria-label="Close session"
          title={kill.error ? describeError(kill.error) : undefined}
        >
          {kill.isPending ? (
            <Spinner className="size-3.5" aria-hidden />
          ) : (
            <X className={cn('size-3.5', kill.error && 'text-destructive')} />
          )}{' '}
          {kill.isPending ? (exited ? 'Closing…' : 'Stopping…') : exited ? 'Close' : 'Stop'}
        </Button>
      </div>

      {returnTo && (
        <Link
          to={returnTo}
          className={
            s.waiting || exited
              ? 'flex items-center gap-2 rounded-surface border border-primary/40 bg-primary/10 px-3 py-2 text-sm'
              : 'flex items-center gap-2 rounded-surface border px-3 py-2 text-sm text-muted-foreground'
          }
        >
          <Smartphone className="size-4 shrink-0 text-primary-ink" />
          <span className="min-w-0 flex-1 truncate">
            {s.waiting || exited
              ? 'Agent done: retest the fixes on the phone'
              : 'Fixing findings from the Test Bench'}
          </span>
          <span className="shrink-0 font-medium text-primary-ink">Back to testing →</span>
        </Link>
      )}

      <AnimatePresence initial={false}>
        {agent && s.waiting && turn && !turn.reviewed && (turn.files ?? 0) > 0 && (
          <motion.div
            key={`turn-${turn.checkpoint ?? 'x'}`}
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0, transition: SPRING.settle }}
            exit={{ opacity: 0, y: -6, transition: SPRING.settle }}
          >
            <Link
              to={deckPath({
                kind: 'local',
                workspaceId: s.workspaceId,
                mode: 'turn',
                ...(turn.checkpoint ? { base: String(turn.checkpoint) } : {}),
              })}
              state={{ from: `/cockpit?session=${s.id}` }}
              className="flex items-center gap-2 rounded-surface border border-primary/40 bg-primary/10 px-3 py-2 text-sm"
            >
              <Layers className="size-4 shrink-0 text-primary-ink" />
              <span className="min-w-0 flex-1 truncate">
                {turn.headline ??
                  `Agent finished, ${turn.files} file${turn.files === 1 ? '' : 's'} changed`}
              </span>
              <span className="shrink-0 font-medium text-primary-ink">Review →</span>
            </Link>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="relative flex min-h-0 flex-1 flex-col">
        <Suspense
          fallback={
            <div className="grid flex-1 place-items-center rounded-surface bg-terminal">
              <Spinner className="size-5 text-terminal-foreground" />
            </div>
          }
        >
          <Terminal
            ref={term}
            sessionId={s.id}
            fontSize={touch ? 12 : 13}
            mood={mood}
            onOutput={onOutput}
          />
        </Suspense>
        {agent && <FinishBurst mood={mood} />}
      </div>

      {touch && !exited && <ExtraKeys onKey={(d) => term.current?.send(d)} />}
      {!exited && (
        <Composer
          kind={s.kind}
          onPrompt={(t) => void sendPrompt(s.id, t)}
          onKeys={(d) => term.current?.send(d)}
        />
      )}
    </div>
  );
}
