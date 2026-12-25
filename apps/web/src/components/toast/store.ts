import { create } from 'zustand';

/**
 * The toast queue. Any code can call `toast.success('Saved')`, even outside React (the query client, the event
 * stream). The layouts in `layouts/` only draw what this store holds.
 *
 * Lifetimes: success and info 4 s, warning 6 s, error until dismissed, loading until updated. A timer only runs while
 * its toast is on screen (the newest `MAX_VISIBLE`) and nothing holds the queue: the pointer on a toast, focus inside
 * one, or a hidden tab. The same message again does not pile up: it bumps a ×N counter and restarts the timer.
 */

export type ToastType = 'success' | 'error' | 'warning' | 'info' | 'loading';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastInput {
  title: string;
  description?: string | undefined;
  type?: ToastType | undefined;
  action?: ToastAction | undefined;
  /** ms; null = until dismissed. Default by type. */
  duration?: number | null | undefined;
  /** Same key = the same toast (×N). Defaults to type + title + description. */
  dedupeKey?: string | undefined;
  /** Reuse (and update) the toast with this id, if it is still there. */
  id?: string | undefined;
}

export interface Toast {
  id: string;
  type: ToastType;
  title: string;
  description: string | undefined;
  action: ToastAction | undefined;
  duration: number | null;
  dedupeKey: string;
  /** How many times this message arrived. */
  count: number;
  /** Changes on every bump or update, so a layout can replay a small "again" motion. */
  rev: number;
  createdAt: number;
}

export const MAX_VISIBLE = 3;
/** Beyond this the oldest waiting toasts are dropped: a burst should never build an endless backlog. */
const MAX_QUEUED = 12;

export const DEFAULT_DURATION: Record<ToastType, number | null> = {
  success: 4000,
  info: 4000,
  warning: 6000,
  error: null,
  loading: null,
};

export type HoldReason = 'hover' | 'focus' | 'hidden';

interface ToastState {
  toasts: Toast[];
  holds: HoldReason[];
  hold: (reason: HoldReason, on: boolean) => void;
  dismiss: (id?: string) => void;
}

let seq = 0;
const nextId = () => `t${Date.now().toString(36)}${(seq++).toString(36)}`;

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  holds: [],
  hold: (reason, on) =>
    set((s) => {
      const has = s.holds.includes(reason);
      if (on === has) return s;
      return { holds: on ? [...s.holds, reason] : s.holds.filter((r) => r !== reason) };
    }),
  dismiss: (id) => set((s) => ({ toasts: id ? s.toasts.filter((t) => t.id !== id) : [] })),
}));

/** The toasts on screen, oldest first. The rest wait their turn. */
export const visibleToasts = (toasts: Toast[]): Toast[] => toasts.slice(-MAX_VISIBLE);

/* ───────────────────────── timers ───────────────────────── */

interface Timer {
  remaining: number;
  startedAt: number | null;
  handle: ReturnType<typeof setTimeout> | null;
  rev: number;
}

const timers = new Map<string, Timer>();

function stop(t: Timer) {
  if (t.handle === null || t.startedAt === null) return;
  clearTimeout(t.handle);
  t.remaining = Math.max(0, t.remaining - (Date.now() - t.startedAt));
  t.handle = null;
  t.startedAt = null;
}

/** Start, pause or drop each toast's timer to match what is on screen and what holds the queue. */
function syncTimers() {
  const { toasts, holds } = useToastStore.getState();
  const shown = new Set(visibleToasts(toasts).map((t) => t.id));
  const held = holds.length > 0;
  const alive = new Set(toasts.map((t) => t.id));
  for (const [id, t] of timers) {
    if (!alive.has(id)) {
      stop(t);
      timers.delete(id);
    }
  }
  for (const toast of toasts) {
    let t = timers.get(toast.id);
    if (toast.duration === null) {
      if (t) {
        stop(t);
        timers.delete(toast.id);
      }
      continue;
    }
    if (!t || t.rev !== toast.rev) {
      if (t) stop(t);
      t = { remaining: toast.duration, startedAt: null, handle: null, rev: toast.rev };
      timers.set(toast.id, t);
    }
    const run = shown.has(toast.id) && !held;
    if (run && t.handle === null) {
      const timer = t;
      timer.startedAt = Date.now();
      timer.handle = setTimeout(() => {
        timers.delete(toast.id);
        useToastStore.getState().dismiss(toast.id);
      }, timer.remaining);
    } else if (!run) {
      stop(t);
    }
  }
}

useToastStore.subscribe(syncTimers);

/** How much of a toast's time is left, 0..1 (1 while it has no timer). For progress rings. */
export function toastProgress(id: string): { left: number; running: boolean } {
  const t = timers.get(id);
  const toast = useToastStore.getState().toasts.find((x) => x.id === id);
  if (!t || !toast || toast.duration === null) return { left: 1, running: false };
  const spent = t.startedAt === null ? 0 : Date.now() - t.startedAt;
  return {
    left: Math.max(0, (t.remaining - spent) / toast.duration),
    running: t.startedAt !== null,
  };
}

/* ───────────────────────── listeners (expressive layer) ───────────────────────── */

export type ToastEvent = { kind: 'new' | 'bump' | 'update'; toast: Toast };
const listeners = new Set<(e: ToastEvent) => void>();

export function onToast(fn: (e: ToastEvent) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const emit = (e: ToastEvent) => {
  for (const fn of listeners) fn(e);
};

/* ───────────────────────── API ───────────────────────── */

function push(input: ToastInput): string {
  const type = input.type ?? 'info';
  const dedupeKey = input.dedupeKey ?? `${type}\n${input.title}\n${input.description ?? ''}`;
  const duration = input.duration === undefined ? DEFAULT_DURATION[type] : input.duration;
  const { toasts } = useToastStore.getState();

  const byId = input.id ? toasts.find((t) => t.id === input.id) : undefined;
  if (byId) {
    const next: Toast = {
      ...byId,
      type,
      title: input.title,
      description: input.description,
      action: input.action,
      duration,
      dedupeKey,
      rev: byId.rev + 1,
    };
    useToastStore.setState({ toasts: toasts.map((t) => (t.id === byId.id ? next : t)) });
    emit({ kind: 'update', toast: next });
    return byId.id;
  }

  const same = type === 'loading' ? undefined : toasts.find((t) => t.dedupeKey === dedupeKey);
  if (same) {
    const next: Toast = { ...same, count: same.count + 1, rev: same.rev + 1, action: input.action };
    // A repeat comes back to the front, so it is seen again.
    useToastStore.setState({ toasts: [...toasts.filter((t) => t.id !== same.id), next] });
    emit({ kind: 'bump', toast: next });
    return same.id;
  }

  const toast: Toast = {
    id: input.id ?? nextId(),
    type,
    title: input.title,
    description: input.description,
    action: input.action,
    duration,
    dedupeKey,
    count: 1,
    rev: 0,
    createdAt: Date.now(),
  };
  useToastStore.setState({ toasts: [...toasts, toast].slice(-MAX_QUEUED) });
  emit({ kind: 'new', toast });
  return toast.id;
}

type Opts = Omit<ToastInput, 'title' | 'type'>;
type Msg<T> = string | ((value: T) => string);
type MsgWithDesc<T> = Msg<T> | { title: Msg<T>; description?: Msg<T> };

function resolve<T>(m: MsgWithDesc<T>, value: T): { title: string; description?: string } {
  const pick = (x: Msg<T>) => (typeof x === 'function' ? x(value) : x);
  if (typeof m === 'object') {
    return {
      title: pick(m.title),
      ...(m.description !== undefined ? { description: pick(m.description) } : {}),
    };
  }
  return { title: pick(m) };
}

export const toast = Object.assign((title: string, opts?: Opts) => push({ ...opts, title }), {
  success: (title: string, opts?: Opts) => push({ ...opts, title, type: 'success' }),
  error: (title: string, opts?: Opts) => push({ ...opts, title, type: 'error' }),
  warning: (title: string, opts?: Opts) => push({ ...opts, title, type: 'warning' }),
  info: (title: string, opts?: Opts) => push({ ...opts, title, type: 'info' }),
  loading: (title: string, opts?: Opts) => push({ ...opts, title, type: 'loading' }),
  /** A spinner that turns into the answer in place. Returns the promise, so it can be awaited as usual. */
  promise<T>(
    p: Promise<T>,
    msgs: { loading: string; success: MsgWithDesc<T>; error: MsgWithDesc<unknown> },
  ): Promise<T> {
    const id = push({ title: msgs.loading, type: 'loading' });
    p.then(
      (v) => push({ id, type: 'success', ...resolve(msgs.success, v) }),
      (e: unknown) => push({ id, type: 'error', ...resolve(msgs.error, e) }),
    );
    return p;
  },
  dismiss: (id?: string) => useToastStore.getState().dismiss(id),
});

/** Tests only. */
export function resetToasts() {
  for (const t of timers.values()) stop(t);
  timers.clear();
  useToastStore.setState({ toasts: [], holds: [] });
}
