import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type CollisionDetection,
  type DragStartEvent,
} from '@dnd-kit/core';
import { ChevronRight, FileText, GitFork, Sparkles } from 'lucide-react';
import { LayoutGroup, motion } from 'motion/react';
import { useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { WorkspaceColor } from '@relay/shared';
import { RepoMark } from '@/components/RepoMark';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';
import { planForest, planOrder, stackProblem, type PlanNode, type PlanRow } from './stackPlan';

export interface MapRow extends PlanRow {
  color: WorkspaceColor;
  agentLabel: string;
}

const ROOT = 'root';

/** The card under the pointer wins; when the pointer is between cards, the most-covered one. */
const collide: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length > 0 ? hits : rectIntersection(args);
};
const DRAG = 'drag:';
const DROP = 'drop:';

/** Exponential ease-out: tiles settle instead of bouncing. */
const SETTLE = { type: 'tween', ease: [0.16, 1, 0.3, 1], duration: 0.42 } as const;

/**
 * The bulk start's order as a picture: each card sits after the card it starts after, joined by a line. Drag a card
 * onto another to stack it there, or onto the base-branch rail to start it straight away. With the keyboard, a focused
 * card takes Alt+↑ (start after the card above) and Alt+← (start from the base branch).
 */
export function StackMap({
  rows,
  locked,
  analyzing,
  proposed,
  highlight,
  onStack,
  orderFilled,
  onOrderBrief,
}: {
  rows: readonly MapRow[];
  locked: boolean;
  /** The AI is reading the cards: the tiles shimmer. */
  analyzing: boolean;
  /** AI proposals not applied yet: child id → the card it would start after. */
  proposed: ReadonlyMap<string, string>;
  /** Cards to light up (a proposal under the pointer). */
  highlight: ReadonlySet<string>;
  onStack: (childId: string, parentId: string | null) => void;
  /** Orders (by first card) whose shared brief has something in it. */
  orderFilled: ReadonlySet<string>;
  /** Opens the shared brief of the order that starts with this card. */
  onOrderBrief: (rootId: string) => void;
}) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const [active, setActive] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const forest = planForest(rows);
  const order = planOrder(rows);
  const titleOf = (id: string) => rows.find((r) => r.card.id === id)?.card.title ?? '';
  const activeRow = active ? rows.find((r) => r.card.id === active) : undefined;

  /** What dropping the dragged card here would do. */
  const verdict = (target: string): { ok: boolean; text: string } | null => {
    if (!active || target === active) return null;
    if (target === ROOT) return { ok: true, text: t('cockpit.bulkStart.order.dropRoot') };
    const problem = stackProblem(rows, active, target);
    return problem
      ? { ok: false, text: t('cockpit.bulkStart.order.dropLoop', { title: titleOf(target) }) }
      : { ok: true, text: t('cockpit.bulkStart.order.dropAfter', { title: titleOf(target) }) };
  };

  const onDragStart = (e: DragStartEvent) => setActive(String(e.active.id).slice(DRAG.length));
  const onDragOver = (e: DragOverEvent) => {
    const id = e.over ? String(e.over.id) : null;
    setOver(id === null ? null : id === ROOT ? ROOT : id.slice(DROP.length));
  };
  const onDragEnd = (e: DragEndEvent) => {
    const child = String(e.active.id).slice(DRAG.length);
    const target = e.over ? String(e.over.id) : null;
    setActive(null);
    setOver(null);
    if (!target) return;
    if (target === ROOT) {
      onStack(child, null);
      return;
    }
    const parent = target.slice(DROP.length);
    if (parent !== child && !stackProblem(rows, child, parent)) onStack(child, parent);
  };

  const onKey = (cardId: string, e: KeyboardEvent) => {
    if (locked || !e.altKey) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onStack(cardId, null);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const i = order.findIndex((o) => o.row.card.id === cardId);
      const above = i > 0 ? order[i - 1]!.row.card.id : null;
      if (above && !stackProblem(rows, cardId, above)) onStack(cardId, above);
    }
  };

  const renderNode = (node: PlanNode<MapRow>, index: number) => (
    <div key={node.row.card.id} className="flex items-start">
      <Tile
        row={node.row}
        parentTitle={node.row.parentCardId ? titleOf(node.row.parentCardId) : null}
        index={index}
        locked={locked}
        analyzing={analyzing}
        reduced={reduced}
        dragging={active === node.row.card.id}
        drop={over === node.row.card.id ? verdict(node.row.card.id) : null}
        proposedAfter={
          proposed.has(node.row.card.id) ? titleOf(proposed.get(node.row.card.id)!) : null
        }
        lit={highlight.has(node.row.card.id)}
        onKeyDown={(e) => onKey(node.row.card.id, e)}
      />
      {node.children.length > 0 && (
        <div className="flex items-start">
          {/* "then": the arrow points from the card to the cards that start after it. */}
          <span aria-hidden className="mt-[1rem] flex shrink-0 items-center text-foreground/35">
            <span className="h-px w-3 bg-current" />
            <ChevronRight className="-ml-1.5 size-3.5" />
          </span>
          <div className="relative grid gap-2">
            {/* The trunk that joins this card's children, from the first child's middle to the last one's. */}
            {node.children.length > 1 && (
              <span
                aria-hidden
                className="absolute top-[1.375rem] bottom-[1.375rem] left-0 w-px bg-foreground/25"
              />
            )}
            {node.children.map((c, i) => (
              <div
                key={c.row.card.id}
                className={cn('relative flex items-start', node.children.length > 1 && 'pl-4')}
              >
                {node.children.length > 1 && (
                  <span
                    aria-hidden
                    className="absolute top-[1.375rem] left-0 h-px w-4 bg-foreground/25"
                  />
                )}
                {renderNode(c, index + i + 1)}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collide}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        setActive(null);
        setOver(null);
      }}
    >
      <div className="grid gap-3">
        <RootRail
          label={t('cockpit.bulkStart.order.rootRail')}
          dragging={active !== null}
          verdict={over === ROOT ? verdict(ROOT) : null}
        />
        <div className="overflow-x-auto pb-1">
          <LayoutGroup>
            <div className="grid gap-2">
              {/* Each stack on a line of its own, read left to right; the independent cards below, side by side. */}
              {forest
                .filter((n) => n.children.length > 0)
                .map((n, i) => (
                  <div key={n.row.card.id} className="flex w-max items-start gap-2">
                    <button
                      type="button"
                      onClick={() => onOrderBrief(n.row.card.id)}
                      aria-label={t('cockpit.bulkStart.orderBrief.chipLabel', {
                        title: n.row.card.title,
                      })}
                      title={t('cockpit.bulkStart.orderBrief.chip')}
                      className="relative mt-2 inline-flex size-8 shrink-0 items-center justify-center rounded-surface border border-hairline text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-foreground focus-visible:outline-none"
                    >
                      <FileText className="size-4" aria-hidden />
                      {orderFilled.has(n.row.card.id) && (
                        <span
                          aria-hidden
                          className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-moss ring-2 ring-background"
                        />
                      )}
                    </button>
                    {renderNode(n, i)}
                  </div>
                ))}
              <div className="flex flex-wrap items-start gap-2">
                {forest.filter((n) => n.children.length === 0).map((n, i) => renderNode(n, i))}
              </div>
            </div>
          </LayoutGroup>
        </div>
      </div>
      {/* In a portal: the dialog is centred with a transform, which would make the overlay's fixed position relative
          to the dialog instead of the viewport, so the card would float away from the pointer. */}
      {createPortal(
        <DragOverlay
          zIndex={70}
          dropAnimation={reduced ? null : { duration: 220, easing: 'cubic-bezier(0.16,1,0.3,1)' }}
        >
          {activeRow ? (
            <div className="w-48 rotate-[-1.5deg] rounded-surface border border-foreground/40 bg-card px-3 py-2 shadow-[0_10px_30px_-12px_rgb(0_0_0/0.35)]">
              <div className="flex items-start gap-2">
                <RepoMark color={activeRow.color} className="mt-0.5" />
                <span className="line-clamp-2 text-sm font-medium">{activeRow.card.title}</span>
              </div>
            </div>
          ) : null}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  );
}

function RootRail({
  label,
  dragging,
  verdict,
}: {
  label: string;
  dragging: boolean;
  verdict: { ok: boolean; text: string } | null;
}) {
  const { setNodeRef } = useDroppable({ id: ROOT });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        'flex items-center gap-2 rounded-surface border border-dashed px-3 py-1.5 text-xs transition-colors duration-200',
        verdict
          ? 'border-foreground bg-foreground/5 text-foreground'
          : dragging
            ? 'border-foreground/40 text-muted-foreground'
            : 'border-hairline text-muted-foreground',
      )}
    >
      <GitFork className="size-3.5 shrink-0 rotate-90" aria-hidden />
      {verdict ? verdict.text : label}
    </div>
  );
}

function Tile({
  row,
  parentTitle,
  index,
  locked,
  analyzing,
  reduced,
  dragging,
  drop,
  proposedAfter,
  lit,
  onKeyDown,
}: {
  row: MapRow;
  parentTitle: string | null;
  index: number;
  locked: boolean;
  analyzing: boolean;
  reduced: boolean;
  dragging: boolean;
  /** The dragged card is over this one: what dropping would do. */
  drop: { ok: boolean; text: string } | null;
  /** The AI proposes this card starts after that title. */
  proposedAfter: string | null;
  lit: boolean;
  onKeyDown: (e: KeyboardEvent) => void;
}) {
  const { t } = useTranslation();
  const id = row.card.id;
  const drag = useDraggable({ id: `${DRAG}${id}`, disabled: locked });
  const dropZone = useDroppable({ id: `${DROP}${id}`, disabled: locked });
  const label = parentTitle
    ? t('cockpit.bulkStart.order.tileAfter', { title: row.card.title, parent: parentTitle })
    : t('cockpit.bulkStart.order.tileRoot', { title: row.card.title });

  return (
    <motion.div
      layoutId={reduced ? undefined : `stack-tile-${id}`}
      layout={!reduced}
      transition={SETTLE}
      ref={dropZone.setNodeRef}
      className="relative"
    >
      <div
        ref={drag.setNodeRef}
        {...drag.attributes}
        {...drag.listeners}
        role="button"
        tabIndex={locked ? -1 : 0}
        aria-label={label}
        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowLeft"
        title={t('cockpit.bulkStart.order.keys')}
        onKeyDown={onKeyDown}
        className={cn(
          'relative w-48 overflow-hidden rounded-surface border bg-card px-3 py-2 text-left transition-[border-color,box-shadow,opacity] duration-200 outline-none',
          'focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-background',
          locked ? 'cursor-default' : 'cursor-grab active:cursor-grabbing',
          dragging && 'opacity-35',
          drop?.ok && 'border-foreground shadow-[0_8px_24px_-14px_rgb(0_0_0/0.45)]',
          drop && !drop.ok && 'border-destructive',
          !drop && proposedAfter && 'border-dashed border-river',
          !drop && !proposedAfter && 'border-hairline',
          lit && 'ring-2 ring-river ring-offset-2 ring-offset-background',
        )}
      >
        <div className="flex items-start gap-2">
          <RepoMark color={row.color} className="mt-0.5" />
          <span className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug font-medium">
            {row.card.title}
          </span>
        </div>
        <p className="mt-1 truncate pl-5 text-xs text-muted-foreground">
          {proposedAfter ? (
            <span className="inline-flex items-center gap-1 text-river-ink">
              <Sparkles className="size-3 shrink-0" aria-hidden />
              {t('cockpit.bulkStart.order.dropAfter', { title: proposedAfter })}
            </span>
          ) : (
            row.agentLabel
          )}
        </p>
        {analyzing && (
          <motion.span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 -left-full w-full bg-gradient-to-r from-transparent via-foreground/[0.07] to-transparent"
            animate={reduced ? { opacity: [0.4, 1, 0.4] } : { x: ['0%', '200%'] }}
            transition={{
              duration: reduced ? 2.4 : 1.6,
              ease: 'easeInOut',
              repeat: Infinity,
              delay: (index % 6) * 0.12,
            }}
          />
        )}
      </div>
      {drop && (
        <motion.p
          initial={reduced ? false : { opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          className={cn(
            'pointer-events-none absolute top-full left-0 z-10 mt-1 w-max max-w-64 rounded-surface border bg-popover px-2 py-1 text-xs shadow-[0_6px_18px_-10px_rgb(0_0_0/0.4)]',
            drop.ok ? 'border-hairline text-foreground' : 'border-destructive text-destructive',
          )}
        >
          {drop.text}
        </motion.p>
      )}
    </motion.div>
  );
}
