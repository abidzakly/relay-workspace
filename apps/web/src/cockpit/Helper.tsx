import {
  Check,
  Globe,
  Hand,
  Hammer,
  type LucideIcon,
  Moon,
  Play,
  Sparkles,
  SquareTerminal,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { type CockpitSession, isConversationKind, type SessionKind } from '@relay/shared';
import { LAND } from '@/lib/motion/patterns';
import { emit } from '@/lib/reward/engine';
import { cn } from '@/lib/utils';

export type HelperState =
  'start' | 'working' | 'needs-you' | 'done' | 'idle' | 'finished' | 'failed';

export type HelperFields = Pick<
  CockpitSession,
  'state' | 'waiting' | 'exitCode' | 'lastOutputAt' | 'restorable'
> &
  Partial<Pick<CockpitSession, 'asking' | 'seen'>>;

/**
 * What a session's helper is doing, from the server's own fields. A kill has no clean exit, so it reads as failed.
 * Waiting splits in two: `needs-you` when the agent asked something (or cannot tell), `done` when its turn simply
 * ended and you have not looked yet. A turn you have looked at is `idle`.
 */
export function helperState(s: HelperFields): HelperState {
  if (s.state === 'exited' && s.restorable) return 'idle';
  if (s.state === 'exited') return s.exitCode === 0 ? 'finished' : 'failed';
  if (s.waiting) {
    if (s.asking !== false) return 'needs-you';
    return s.seen ? 'idle' : 'done';
  }
  if (s.lastOutputAt === null) return 'start';
  return s.state === 'running' ? 'working' : 'idle';
}

const LOOK: Record<HelperState, { mark: LucideIcon; fill: string; text: string }> = {
  start: { mark: Sparkles, fill: 'fill-muted-foreground', text: 'text-muted-foreground' },
  working: { mark: Hammer, fill: 'fill-moss', text: 'text-moss' },
  'needs-you': { mark: Hand, fill: 'fill-primary', text: 'text-primary' },
  done: { mark: Check, fill: 'fill-moss', text: 'text-moss' },
  idle: { mark: Moon, fill: 'fill-muted-foreground', text: 'text-muted-foreground' },
  finished: { mark: Check, fill: 'fill-moss', text: 'text-moss' },
  failed: { mark: X, fill: 'fill-destructive', text: 'text-destructive' },
};

/** Sessions that are not an agent show what they are instead of the helper figure. */
const KIND_ICON: Partial<Record<SessionKind, LucideIcon>> = {
  shell: SquareTerminal,
  web: Globe,
  flutter: Play,
};

/** A small helper at their desk. It lands when its state changes, then rests. Its word is never left out. */
export function Helper({
  session,
  showWord = true,
  size = 'sm',
}: {
  session: Pick<CockpitSession, 'kind' | 'state' | 'waiting' | 'exitCode' | 'lastOutputAt'>;
  showWord?: boolean;
  /** `lg`: the figure on its own in the Cockpit's session dock; `md`: the same dock, slimmed while a chat is open. */
  size?: 'sm' | 'md' | 'lg';
}) {
  const { t } = useTranslation();
  const state = helperState(session);
  const look = LOOK[state];
  const KindIcon = isConversationKind(session.kind) ? undefined : KIND_ICON[session.kind];
  const box = size === 'lg' ? 'h-7 w-6' : size === 'md' ? 'h-5 w-4' : 'h-4 w-3.5';
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {KindIcon ? (
        <motion.span
          key={state}
          variants={LAND}
          initial="hidden"
          animate="shown"
          aria-hidden
          className={cn('grid shrink-0 place-items-center', box, look.text)}
        >
          <KindIcon className="size-full" strokeWidth={2.25} />
        </motion.span>
      ) : (
        <motion.svg
          key={state}
          variants={LAND}
          initial="hidden"
          animate="shown"
          viewBox="0 0 16 20"
          aria-hidden
          className={cn('shrink-0', box, look.fill)}
        >
          <circle cx="8" cy="5" r="4" />
          <rect x="3" y="10" width="10" height="9" rx="3" />
          {state === 'needs-you' && <rect x="13" y="2" width="2.5" height="10" rx="1.25" />}
        </motion.svg>
      )}
      {size === 'sm' && <look.mark aria-hidden className="size-3 text-muted-foreground" />}
      <span className={cn('text-2xs text-muted-foreground', !showWord && 'sr-only')}>
        {t(`cockpit.helper.${state}`)}
      </span>
    </span>
  );
}

/** A pop when an agent's session is seen finishing cleanly. A failure, a kill or a plain shell earns nothing. */
export function useFinishedSessionReward(
  sessions: readonly Pick<CockpitSession, 'id' | 'kind' | 'title' | 'state' | 'exitCode'>[],
) {
  const last = useRef(new Map<string, CockpitSession['state']>());
  useEffect(() => {
    for (const s of sessions) {
      const before = last.current.get(s.id);
      last.current.set(s.id, s.state);
      const agent = isConversationKind(s.kind);
      if (!agent || before === undefined || before === 'exited') continue;
      if (s.state !== 'exited' || s.exitCode !== 0) continue;
      emit({
        level: 'pop',
        key: `session:${s.id}:finished`,
        persist: true,
        title: `${s.title} finished`,
      });
    }
  }, [sessions]);
}
