import { ChevronRight, CircleStop, Lock, type LucideIcon } from 'lucide-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { cn } from '@/lib/utils';
import {
  partsOf,
  shownPartState,
  type PartFields,
  type PartInfo,
  type PartState,
} from './sessionParts';

/**
 * The pieces every session list uses to show the parts of a piece of work: the "Part 2 of 3" badge, the icon of a part
 * that takes no messages, its status word, and the "earlier parts" toggle under the live part.
 */

/** Paused has no icon: it draws like an idle session (see `shownPartState`). */
const ICON: Record<Exclude<PartState, 'active' | 'paused'>, LucideIcon> = {
  moved: Lock,
  ended: CircleStop,
};

/** Row tone of a part that takes no messages: paused stays readable, moved recedes, ended recedes most. */
export const PART_TONE: Record<PartState, string> = {
  active: '',
  paused: '',
  moved: 'opacity-75',
  ended: 'opacity-55',
};

/** "Part 2 of 3"; nothing for a session that never split. */
export function PartBadge({
  info,
  className,
}: {
  info: Pick<PartInfo<PartFields>, 'n' | 'total'> | undefined;
  className?: string;
}) {
  const { t } = useTranslation();
  if (!info || info.total < 2) return null;
  return (
    <span
      className={cn(
        'shrink-0 rounded-full border border-hairline px-1.5 text-2xs whitespace-nowrap text-muted-foreground tabular-nums',
        className,
      )}
    >
      {t('cockpit.parts.badge', { n: info.n, total: info.total })}
    </span>
  );
}

/** The figure of a part that takes no messages and will not again: lock (moved on) or stop (ended). */
export function PartStateIcon({
  state,
  className,
}: {
  state: Exclude<PartState, 'active' | 'paused'>;
  className?: string;
}) {
  const Icon = ICON[state];
  return <Icon aria-hidden className={cn('shrink-0 text-muted-foreground', className)} />;
}

/** A non-active part's word: "Paused", "Moved on → Part 3", "Ended". */
export function partWord(
  t: TFunction,
  state: Exclude<PartState, 'active'>,
  s: Pick<PartFields, 'continuedIn'>,
  parts: ReadonlyMap<string, PartInfo<PartFields>>,
): string {
  if (state === 'moved') {
    const n = s.continuedIn ? parts.get(s.continuedIn.id)?.n : undefined;
    return n ? t('cockpit.parts.movedTo', { n }) : t('cockpit.parts.state.moved');
  }
  return t(`cockpit.parts.state.${state}`);
}

/** Which pieces of work show their earlier parts, by the id of Part 1; kept in this browser (`relay-parts-open`). */
export const usePartsOpen = create<{
  open: Record<string, boolean>;
  toggle: (key: string, now: boolean) => void;
}>()(
  persist(
    (set) => ({
      open: {},
      toggle: (key, now) => set((x) => ({ open: { ...x.open, [key]: !now } })),
    }),
    {
      name: 'relay-parts-open',
      version: 1,
      partialize: (x) => ({ open: x.open }),
      // Saved data that is not a map of ids to true/false starts over.
      merge: (saved, cur) => {
        const raw = (saved as { open?: unknown } | undefined)?.open;
        const open: Record<string, boolean> = {};
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          for (const [k, v] of Object.entries(raw)) if (typeof v === 'boolean') open[k] = v;
        }
        return { ...cur, open };
      },
    },
  ),
);

/**
 * Whether a chain shows its earlier parts: as the user left it, else open while one of them is the open session.
 * `open`: `usePartsOpen`'s map.
 */
export function chainOpen(
  info: PartInfo<PartFields>,
  active: string | null,
  open: Readonly<Record<string, boolean>>,
): { key: string; open: boolean } {
  const key = info.chain.parts[0]?.id ?? '';
  const holdsActive = info.chain.parts.some((p) => p.id === active && p !== info.chain.live);
  return { key, open: open[key] ?? holdsActive };
}

/** "▸ 2 earlier parts" under the live part; opens or folds them. */
export function EarlierPartsToggle({
  count,
  open,
  onToggle,
  className,
}: {
  count: number;
  open: boolean;
  onToggle: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className={cn(
        'flex items-center gap-1 rounded-control py-0.5 text-2xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        className,
      )}
    >
      <ChevronRight
        aria-hidden
        className={cn(
          'size-3 transition-transform motion-reduce:transition-none',
          open && 'rotate-90',
        )}
      />
      {open ? t('cockpit.parts.hide', { count }) : t('cockpit.parts.show', { count })}
    </button>
  );
}

/** A part that takes no messages, as its icon and word (the header's place for the helper); null for an active one. */
export function PartStatus({ s, sessions }: { s: PartFields; sessions: readonly PartFields[] }) {
  const { t } = useTranslation();
  const ps = shownPartState(s);
  if (ps === 'active') return null;
  return (
    <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
      <PartStateIcon state={ps} className="size-3" />
      {partWord(t, ps, s, partsOf(sessions))}
    </span>
  );
}
