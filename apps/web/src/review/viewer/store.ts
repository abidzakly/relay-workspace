import { create } from 'zustand';

/**
 * The code viewer's tabs, like an IDE: one or two panes side by side, each with its own tabs, and each tab with a
 * browser-style history (a click on a class opens its file in the same tab; Back returns, Forward goes again).
 * Lives while the viewer is open; opening it for another MR or compare starts fresh.
 */

/** Where files are read from: an MR (base / head of its diff) or a branch compare (from / to). */
export type ViewerSource =
  | { kind: 'mr'; repo: string; iid: number }
  | { kind: 'compare'; repo: string; from: string; to: string };

export interface ViewerEntry {
  path: string;
  /** The path before a rename (base side). */
  oldPath: string | null;
  /** Line to scroll to and mark (head side unless `side` is 'old'). */
  line: number | null;
  side: 'new' | 'old';
  /** Where the reader left this entry, restored on Back / Forward. */
  scroll: number | null;
}

export interface ViewerTab {
  id: string;
  history: ViewerEntry[];
  index: number;
}

export interface ViewerPane {
  tabs: ViewerTab[];
  active: string | null;
}

/** How a click opens a file: in place (history), in a new tab, or in the other pane. */
export type OpenHow = 'current' | 'tab' | 'side';

export interface OpenOptions {
  oldPath?: string | null;
  line?: number | null;
  side?: 'new' | 'old';
  /** A Cockpit workspace holding this repo: the toolbar offers "Edit in the Cockpit". */
  cockpitWorkspace?: string | null;
}

interface State {
  open: boolean;
  source: ViewerSource | null;
  cockpitWorkspace: string | null;
  panes: ViewerPane[];
  focus: number;
  /** Open the viewer on a file (from a thread, a diff header, the deck…). An open tab of that file is reused. */
  show: (source: ViewerSource, path: string, o?: OpenOptions) => void;
  close: () => void;
  /** Go to a file from inside the viewer. `scroll` = where the reader is now, kept for Back. */
  go: (pane: number, entry: ViewerEntry, how: OpenHow, scroll: number | null) => void;
  back: (pane: number, scroll: number | null) => void;
  forward: (pane: number, scroll: number | null) => void;
  activate: (pane: number, id: string) => void;
  closeTab: (pane: number, id: string) => void;
  moveTab: (pane: number, id: string) => void;
  toggleSplit: () => void;
  setFocus: (pane: number) => void;
}

let seq = 0;
const tabOf = (entry: ViewerEntry): ViewerTab => ({
  id: `t${++seq}`,
  history: [entry],
  index: 0,
});

export const entryOf = (path: string, o: OpenOptions = {}): ViewerEntry => ({
  path,
  oldPath: o.oldPath ?? null,
  line: o.line ?? null,
  side: o.side ?? 'new',
  scroll: null,
});

export const currentEntry = (t: ViewerTab): ViewerEntry => t.history[t.index]!;

const sameSource = (a: ViewerSource | null, b: ViewerSource) =>
  a !== null &&
  a.repo === b.repo &&
  (a.kind === 'mr' && b.kind === 'mr'
    ? a.iid === b.iid
    : a.kind === 'compare' && b.kind === 'compare' && a.from === b.from && a.to === b.to);

/** Replace pane `i` (immutably). */
const withPane = (panes: ViewerPane[], i: number, f: (p: ViewerPane) => ViewerPane) =>
  panes.map((p, k) => (k === i ? f(p) : p));

/** Keep the current entry's scroll before leaving it. */
const keepScroll = (t: ViewerTab, scroll: number | null): ViewerTab =>
  scroll === null
    ? t
    : {
        ...t,
        history: t.history.map((e, k) => (k === t.index ? { ...e, scroll, line: null } : e)),
      };

const addTab = (p: ViewerPane, t: ViewerTab): ViewerPane => {
  const at = p.tabs.findIndex((x) => x.id === p.active);
  const tabs = [...p.tabs];
  tabs.splice(at < 0 ? tabs.length : at + 1, 0, t);
  return { tabs, active: t.id };
};

export const useCodeViewer = create<State>()((set, get) => ({
  open: false,
  source: null,
  cockpitWorkspace: null,
  panes: [{ tabs: [], active: null }],
  focus: 0,

  show: (source, path, o = {}) => {
    const entry = entryOf(path, o);
    const s = get();
    const cockpitWorkspace = o.cockpitWorkspace ?? null;
    if (!sameSource(s.source, source)) {
      const t = tabOf(entry);
      set({
        open: true,
        source,
        cockpitWorkspace,
        panes: [{ tabs: [t], active: t.id }],
        focus: 0,
      });
      return;
    }
    // Same MR: reuse a tab already on this file (it moves to the asked line), else a new tab in the focused pane.
    for (let i = 0; i < s.panes.length; i++) {
      const t = s.panes[i]!.tabs.find((x) => currentEntry(x).path === path);
      if (!t) continue;
      set({
        open: true,
        cockpitWorkspace,
        focus: i,
        panes: withPane(s.panes, i, (p) => ({
          active: t.id,
          tabs: p.tabs.map((x) =>
            x.id === t.id
              ? {
                  ...x,
                  history: x.history.map((e, k) =>
                    k === x.index ? { ...e, line: entry.line, side: entry.side, scroll: null } : e,
                  ),
                }
              : x,
          ),
        })),
      });
      return;
    }
    set({
      open: true,
      cockpitWorkspace,
      panes: withPane(s.panes, s.focus, (p) => addTab(p, tabOf(entry))),
    });
  },

  close: () => set({ open: false }),

  go: (pane, entry, how, scroll) => {
    const s = get();
    if (how === 'side') {
      const other = s.panes.length === 1 ? 1 : 1 - pane;
      const panes = s.panes.length === 1 ? [...s.panes, { tabs: [], active: null }] : s.panes;
      set({ panes: withPane(panes, other, (p) => addTab(p, tabOf(entry))), focus: other });
      return;
    }
    if (how === 'tab') {
      set({ panes: withPane(s.panes, pane, (p) => addTab(p, tabOf(entry))), focus: pane });
      return;
    }
    set({
      focus: pane,
      panes: withPane(s.panes, pane, (p) => {
        if (!p.active) {
          const t = tabOf(entry);
          return { tabs: [...p.tabs, t], active: t.id };
        }
        return {
          ...p,
          tabs: p.tabs.map((t) => {
            if (t.id !== p.active) return t;
            const kept = keepScroll(t, scroll);
            const history = [...kept.history.slice(0, kept.index + 1), entry];
            return { ...kept, history, index: history.length - 1 };
          }),
        };
      }),
    });
  },

  back: (pane, scroll) => step(set, get, pane, -1, scroll),
  forward: (pane, scroll) => step(set, get, pane, 1, scroll),

  activate: (pane, id) =>
    set((s) => ({ focus: pane, panes: withPane(s.panes, pane, (p) => ({ ...p, active: id })) })),

  closeTab: (pane, id) =>
    set((s) => {
      const panes = withPane(s.panes, pane, (p) => {
        const at = p.tabs.findIndex((t) => t.id === id);
        const tabs = p.tabs.filter((t) => t.id !== id);
        const active =
          p.active !== id ? p.active : (tabs[Math.min(at, tabs.length - 1)]?.id ?? null);
        return { tabs, active };
      });
      // An emptied second pane goes away; an emptied only pane closes the viewer.
      const kept = panes.filter((p, k) => p.tabs.length > 0 || (k === 0 && panes.length === 1));
      if (kept.length === 0 || (kept.length === 1 && kept[0]!.tabs.length === 0))
        return { open: false, panes: [{ tabs: [], active: null }], focus: 0 };
      return { panes: kept, focus: Math.min(s.focus, kept.length - 1) };
    }),

  moveTab: (pane, id) =>
    set((s) => {
      const tab = s.panes[pane]?.tabs.find((t) => t.id === id);
      if (!tab) return s;
      const other = s.panes.length === 1 ? 1 : 1 - pane;
      let panes = s.panes.length === 1 ? [...s.panes, { tabs: [], active: null }] : s.panes;
      panes = withPane(panes, pane, (p) => {
        const tabs = p.tabs.filter((t) => t.id !== id);
        return { tabs, active: p.active === id ? (tabs[0]?.id ?? null) : p.active };
      });
      panes = withPane(panes, other, (p) => addTab(p, tab));
      const kept = panes.filter((p) => p.tabs.length > 0);
      return { panes: kept, focus: kept.length === 1 ? 0 : other };
    }),

  toggleSplit: () =>
    set((s) => {
      if (s.panes.length === 2) {
        // Close the split: the right pane's tabs join the left.
        const [a, b] = s.panes as [ViewerPane, ViewerPane];
        return {
          panes: [{ tabs: [...a.tabs, ...b.tabs], active: a.active ?? b.active }],
          focus: 0,
        };
      }
      // Open it on the file in front, like an IDE's "split right".
      const cur = s.panes[0]!.tabs.find((t) => t.id === s.panes[0]!.active);
      const t = cur ? tabOf({ ...currentEntry(cur), line: null }) : null;
      return {
        panes: [s.panes[0]!, t ? { tabs: [t], active: t.id } : { tabs: [], active: null }],
        focus: 1,
      };
    }),

  setFocus: (focus) => set((s) => (s.focus === focus ? s : { focus })),
}));

function step(
  set: (p: Partial<State>) => void,
  get: () => State,
  pane: number,
  dir: 1 | -1,
  scroll: number | null,
) {
  const s = get();
  set({
    focus: pane,
    panes: withPane(s.panes, pane, (p) => ({
      ...p,
      tabs: p.tabs.map((t) => {
        if (t.id !== p.active) return t;
        const index = t.index + dir;
        if (index < 0 || index >= t.history.length) return t;
        return { ...keepScroll(t, scroll), index };
      }),
    })),
  });
}

/** Open the code viewer on a file. */
export const openCodeViewer = (source: ViewerSource, path: string, o?: OpenOptions) =>
  useCodeViewer.getState().show(source, path, o);
