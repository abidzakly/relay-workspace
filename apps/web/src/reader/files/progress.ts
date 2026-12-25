import { create } from 'zustand';

/**
 * What a document is busy with while it is shown: fetching its original (`download`), reading it (`parse`), drawing
 * its pages (`layout`), or setting its text in the Reader (`text`). `done` / `total` make the step measurable; without
 * them the loaders show an open-ended sweep.
 */
export type LoadStage = 'download' | 'parse' | 'layout' | 'text';

export interface LoadProgress {
  stage: LoadStage;
  done?: number;
  total?: number;
  unit?: 'bytes' | 'pages' | 'sheets';
}

interface LoadState {
  by: Record<string, LoadProgress | undefined>;
  set: (id: string, p: LoadProgress | null) => void;
}

/** Per document, so the mode switch, the pane bar and the loader all read the same step. */
const useLoadStore = create<LoadState>()((set) => ({
  by: {},
  set: (id, p) =>
    set((s) => {
      const cur = s.by[id];
      if (!p) return cur ? { by: { ...s.by, [id]: undefined } } : s;
      if (cur && cur.stage === p.stage && cur.done === p.done && cur.total === p.total) return s;
      return { by: { ...s.by, [id]: p } };
    }),
}));

export const useLoadProgress = (id: string | null): LoadProgress | null =>
  useLoadStore((s) => (id ? (s.by[id] ?? null) : null));

export const reportLoad = (id: string, p: LoadProgress | null) =>
  useLoadStore.getState().set(id, p);

/** Ends `stage` for a document, leaving any other step (an original still loading) alone. */
export const clearLoad = (id: string, stage: LoadStage) => {
  const st = useLoadStore.getState();
  if (st.by[id]?.stage === stage) st.set(id, null);
};

/** 0–1 when the step is measurable, else null. */
export const fractionOf = (p: LoadProgress | null): number | null =>
  p?.total && p.done !== undefined ? Math.min(1, Math.max(0, p.done / p.total)) : null;
