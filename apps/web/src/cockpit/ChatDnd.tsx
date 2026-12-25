import {
  DndContext,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  TouchSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { ChatMeta, ChatSessionPatch } from '@relay/shared';
import { cn } from '@/lib/utils';

/**
 * Drag a chat in the sidebar: onto Pinned to pin it, onto a project to move it in, onto Chats to take it out of its
 * project. A drop is the same change as the row's "…" menu (pin / move to project), no new server call.
 * Pointer (6 px, so a click and a double-click rename still work), touch (hold 180 ms) and keyboard (Space, arrows,
 * Space; Escape cancels).
 */

export type ChatDropTarget =
  { kind: 'pinned' } | { kind: 'loose' } | { kind: 'project'; id: string };

const dropId = (t: ChatDropTarget): string => (t.kind === 'project' ? `project:${t.id}` : t.kind);

function parseDropId(id: UniqueIdentifier | undefined | null): ChatDropTarget | null {
  if (id === 'pinned' || id === 'loose') return { kind: id };
  if (typeof id === 'string' && id.startsWith('project:')) {
    return { kind: 'project', id: id.slice('project:'.length) };
  }
  return null;
}

/** What a drop changes for a chat; null when it is already there. */
export function patchForDrop(
  chat: ChatMeta | undefined,
  target: ChatDropTarget,
  knownProjects: ReadonlySet<string>,
): ChatSessionPatch | null {
  const pinned = Boolean(chat?.pinned);
  const projectId = chat?.projectId && knownProjects.has(chat.projectId) ? chat.projectId : null;
  switch (target.kind) {
    case 'pinned':
      return pinned ? null : { pinned: true };
    case 'project':
      if (!pinned && projectId === target.id) return null;
      return { ...(pinned ? { pinned: false } : {}), projectId: target.id };
    case 'loose':
      if (!pinned && !projectId) return null;
      return {
        ...(pinned ? { pinned: false } : {}),
        ...(chat?.projectId ? { projectId: null } : {}),
      };
  }
}

/** Pointer: the zone under it. Keyboard (no pointer): the zone the dragged row overlaps. */
const collision: CollisionDetection = (args) =>
  args.pointerCoordinates ? pointerWithin(args) : rectIntersection(args);

const EXPAND_AFTER_MS = 500;

/** Zones appear and folders open while dragging: measure them all the time so the pointer hits the right one. */
const MEASURING = { droppable: { strategy: MeasuringStrategy.Always } };

interface Ghost {
  left: number;
  top: number;
  width: number;
}

/** Where the pointer (or finger) is in a pointer/touch event; null for a key press. */
function pointOf(e: Event | null): { x: number; y: number } | null {
  if (!e) return null;
  if ('touches' in e) {
    const t = (e as TouchEvent).touches[0] ?? (e as TouchEvent).changedTouches[0];
    return t ? { x: t.clientX, y: t.clientY } : null;
  }
  if ('clientX' in e) return { x: (e as MouseEvent).clientX, y: (e as MouseEvent).clientY };
  return null;
}

export function ChatDnd({
  children,
  titleOf,
  targetLabel,
  overlay,
  onDrop,
  onHoverProject,
}: {
  /** Gets the dragged chat's id (or null) when it is a function. */
  children: ReactNode | ((dragging: string | null) => ReactNode);
  titleOf: (chatId: string) => string;
  targetLabel: (t: ChatDropTarget) => string;
  overlay: (chatId: string) => ReactNode;
  /** Called on every drop on a zone; decide there whether it changes anything. */
  onDrop: (chatId: string, target: ChatDropTarget) => void;
  /** A chat has been held over this project for a moment (open it if it is folded). */
  onHoverProject: (projectId: string) => void;
}) {
  const { t } = useTranslation();
  const [active, setActive] = useState<string | null>(null);
  const [ghost, setGhost] = useState<Ghost | null>(null);
  /** The row's box when it was picked up, and where in it the pointer held it (null: keyboard). */
  const grab = useRef<{ rect: DOMRect; dx: number; dy: number; pointer: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, {
      // Enter still opens the chat; Space picks it up.
      keyboardCodes: {
        start: ['Space'],
        cancel: ['Escape'],
        end: ['Space', 'Enter'],
      },
    }),
  );

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clearTimer, []);

  /*
   * The dragged row is drawn here, not by dnd-kit's DragOverlay: the overlay follows the row's re-measured box, and the
   * row moves when Pinned shows up or a folder opens, so it drifted away from the pointer. This one keeps the spot
   * the row was held by under the pointer.
   */
  const pointerDrag = active !== null && grab.current?.pointer === true;
  useEffect(() => {
    if (!pointerDrag) return;
    const follow = (e: Event) => {
      const p = pointOf(e);
      const g = grab.current;
      if (!p || !g) return;
      setGhost({ left: p.x - g.dx, top: p.y - g.dy, width: g.rect.width });
    };
    window.addEventListener('pointermove', follow, { passive: true });
    window.addEventListener('touchmove', follow, { passive: true });
    return () => {
      window.removeEventListener('pointermove', follow);
      window.removeEventListener('touchmove', follow);
    };
  }, [pointerDrag]);

  const start = (e: DragStartEvent) => {
    // Measured now, before the list re-renders (and shifts) for the drag.
    const el = (e.activatorEvent.target as Element | null)?.closest('[data-chat-drag]');
    const rect = el?.getBoundingClientRect();
    if (rect) {
      const p = pointOf(e.activatorEvent);
      grab.current = {
        rect,
        dx: p ? p.x - rect.left : 0,
        dy: p ? p.y - rect.top : 0,
        pointer: p !== null,
      };
      setGhost({ left: rect.left, top: rect.top, width: rect.width });
    } else {
      grab.current = null;
      setGhost(null);
    }
    setActive(String(e.active.id));
  };

  // Keyboard: no pointer to follow, so move the row by the distance dnd-kit moved it.
  const move = (e: DragMoveEvent) => {
    const g = grab.current;
    if (!g || g.pointer) return;
    setGhost({ left: g.rect.left + e.delta.x, top: g.rect.top + e.delta.y, width: g.rect.width });
  };

  const stop = () => {
    clearTimer();
    setActive(null);
    setGhost(null);
    grab.current = null;
  };

  const over = (e: DragOverEvent) => {
    clearTimer();
    const target = parseDropId(e.over?.id);
    if (target?.kind === 'project') {
      timer.current = setTimeout(() => onHoverProject(target.id), EXPAND_AFTER_MS);
    }
  };

  const name = (id: UniqueIdentifier) => titleOf(String(id));
  const where = (id: UniqueIdentifier | undefined) => {
    const target = parseDropId(id);
    return target ? targetLabel(target) : null;
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      measuring={MEASURING}
      onDragStart={start}
      onDragMove={move}
      onDragOver={over}
      onDragCancel={stop}
      onDragEnd={(e) => {
        stop();
        const target = parseDropId(e.over?.id);
        if (target) onDrop(String(e.active.id), target);
      }}
      accessibility={{
        screenReaderInstructions: { draggable: t('cockpit.chats.dnd.instructions') },
        announcements: {
          onDragStart: ({ active: a }) => t('cockpit.chats.dnd.picked', { title: name(a.id) }),
          onDragOver: ({ over: o }) => {
            const label = where(o?.id);
            return label ? t('cockpit.chats.dnd.over', { target: label }) : undefined;
          },
          onDragEnd: ({ active: a, over: o }) => {
            const label = where(o?.id);
            return label
              ? t('cockpit.chats.dnd.moved', { title: name(a.id), target: label })
              : t('cockpit.chats.dnd.cancelled', { title: name(a.id) });
          },
          onDragCancel: ({ active: a }) => t('cockpit.chats.dnd.cancelled', { title: name(a.id) }),
        },
      }}
    >
      {typeof children === 'function' ? children(active) : children}
      {/*
        On the page's top layer: the sidebar sits inside transformed (animated) boxes, and a transformed ancestor
        makes `position: fixed` relative to it.
      */}
      {active &&
        ghost &&
        createPortal(
          <div
            aria-hidden
            className="pointer-events-none fixed z-[60]"
            style={{ left: ghost.left, top: ghost.top, width: ghost.width }}
          >
            {overlay(active)}
          </div>,
          document.body,
        )}
    </DndContext>
  );
}

/** A place a chat can be dropped; it lights up while a chat is over it. */
export function ChatDropZone({
  target,
  className,
  children,
}: {
  target: ChatDropTarget;
  className?: string;
  children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: dropId(target) });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        'rounded-control transition-colors',
        isOver && 'bg-card/70 ring-1 ring-ring/40',
        className,
      )}
    >
      {children}
    </div>
  );
}

/** A chat row's drag handle props; the whole row button is the handle. */
export function useChatDrag(chatId: string, disabled: boolean) {
  const { t } = useTranslation();
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({
    id: chatId,
    disabled,
    attributes: { roleDescription: t('cockpit.chats.dnd.role') },
  });
  return {
    setNodeRef,
    handle: { ...attributes, ...listeners, 'data-chat-drag': '' },
    isDragging,
  };
}
