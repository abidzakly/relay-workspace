import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ActionQueueView,
  BranchFiles,
  BranchFilesCheck,
  CardStartAttachment,
  CockpitSession,
  FlutterDevice,
  FlutterRunMode,
  NotionDocLink,
  RunTargets,
  SessionFigmaLink,
  SessionMrLink,
  SessionBenchLink,
  SessionStart,
} from '@relay/shared';
import { del, get, post } from './api';

/** Cockpit sessions. SSE `cockpit.changed {what:'sessions'}` refreshes the list. */
export interface TurnInfo {
  checkpoint: number | null;
  files: number | null;
  headline: string | null;
  at: number;
  reviewed?: boolean;
}
export type SessionView = CockpitSession & {
  turn: TurnInfo | null;
  /** The MR this agent session was started from (MR Detail ↔ Cockpit). */
  mr?: SessionMrLink;
  /** Figma nodes the session knows by label, mentionable as `@figma:<label>`. */
  figma?: SessionFigmaLink[];
  /** Notion docs the session knows by label (`@notion:<label>`). */
  notion?: { label: string; title: string; url: string; auto: boolean }[];
  /** Suggested actions clicked while the agent worked: they run when its turn ends. */
  actionQueue?: ActionQueueView;
  /** The Test Bench this session works on: it may propose finding changes, and "Back to test device" goes there. */
  bench?: SessionBenchLink;
};

export const sessionKeys = {
  list: ['cockpit', 'sessions'] as const,
  devices: (ws: string) => ['cockpit', 'devices', ws] as const,
  runTargets: (ws: string) => ['cockpit', 'run-targets', ws] as const,
};

const RUN_PREFS = (ws: string) => `cockpit:run:${ws}`;
const RUN_MODES = new Set<string>(['debug', 'profile', 'release']);

/** Last flavor and mode for this workspace. A missing or broken value is debug with no flavor. */
export function readRunPrefs(ws: string): { flavor: string; mode: FlutterRunMode } {
  try {
    const raw = localStorage.getItem(RUN_PREFS(ws));
    if (!raw) return { flavor: '', mode: 'debug' };
    const p = JSON.parse(raw) as { flavor?: unknown; mode?: unknown };
    return {
      flavor: typeof p.flavor === 'string' ? p.flavor : '',
      mode:
        typeof p.mode === 'string' && RUN_MODES.has(p.mode) ? (p.mode as FlutterRunMode) : 'debug',
    };
  } catch {
    return { flavor: '', mode: 'debug' };
  }
}

export function saveRunPrefs(ws: string, flavor: string, mode: FlutterRunMode): void {
  try {
    localStorage.setItem(RUN_PREFS(ws), JSON.stringify({ flavor, mode }));
  } catch {
    /* private mode: the choice still applies to this run */
  }
}

/** The flavor to send. One entrypoint wins. Several use `saved` only when it is one of them. */
export function pickedFlavor(flavors: readonly string[], saved: string): string {
  if (flavors.length === 1) return flavors[0]!;
  return flavors.includes(saved) ? saved : '';
}

const e = encodeURIComponent;

export function useSessions({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: sessionKeys.list,
    queryFn: async () => (await get<{ items: SessionView[] }>('/api/cockpit/sessions')).items,
    refetchInterval: 10_000,
    enabled,
  });
}

/**
 * Where the session list stands, for the views that would otherwise read "no sessions": still loading, or failed with
 * nothing to show. A failed background refresh keeps the list already on screen. Same query, no extra request.
 */
export function useSessionsLoad() {
  const q = useSessions();
  return {
    loading: q.isPending && !q.error,
    error: q.data ? null : q.error,
    retry: () => void q.refetch(),
  };
}

export function useStartSession() {
  const qc = useQueryClient();
  return useMutation<
    CockpitSession,
    Error,
    Partial<SessionStart> & Pick<SessionStart, 'workspaceId' | 'kind'>
  >({
    mutationFn: (b) => post('/api/cockpit/sessions', b),
    onSuccess: () => void qc.invalidateQueries({ queryKey: sessionKeys.list }),
  });
}

export const sendInput = (id: string, data: string) =>
  post<{ ok: boolean }>(`/api/cockpit/sessions/${e(id)}/input`, { data });
/** A chat message; `attachments` are files the agent opens (saved next to the workspace, never committed). */
export const sendPrompt = (
  id: string,
  data: string,
  attachments?: CardStartAttachment[],
  /** Notion docs attached in the composer: Relay reads and saves them for the agent first. */
  notionDocs?: NotionDocLink[],
) =>
  post<{ checkpoint: number | null }>(`/api/cockpit/sessions/${e(id)}/prompt`, {
    data,
    ...(attachments && attachments.length > 0 ? { attachments } : {}),
    ...(notionDocs && notionDocs.length > 0 ? { notionDocs } : {}),
  });
/**
 * Prompt versions (`promptBranches.ts`). `edit`: the message at `turn` gets a new version with `text`; files it had
 * (`keepPaths`) go again, new ones are saved. `switch`: show and continue another version. `files`: only the working
 * copy, back to how the version shown left it.
 */
export type BranchBody =
  | {
      op: 'edit';
      turn: number;
      files: BranchFiles;
      text: string;
      attachments?: CardStartAttachment[];
      keepPaths?: string[];
    }
  | { op: 'switch'; turn: number; version: number }
  | { op: 'files'; files: BranchFiles };
export const branchSession = (id: string, body: BranchBody) =>
  post<{ checkpoint: number | null }>(`/api/cockpit/sessions/${e(id)}/branch`, body);
/** What going back to an earlier point does to the files. `turn` unset: the first message after a switch. */
export const branchCheck = (id: string, turn?: number) =>
  post<BranchFilesCheck>(
    `/api/cockpit/sessions/${e(id)}/branch-check`,
    turn === undefined ? {} : { turn },
  );
/** The open session's finished turn was looked at: it turns idle, and its "finished" notice is not sent. */
export const markSessionSeen = (id: string) =>
  post<{ ok: boolean }>(`/api/cockpit/sessions/${e(id)}/seen`, {});
export const resizeSession = (id: string, cols: number, rows: number) =>
  post<{ ok: boolean }>(`/api/cockpit/sessions/${e(id)}/resize`, { cols, rows });

export function useKillSession() {
  const qc = useQueryClient();
  return useMutation<{ ok: boolean }, Error, string>({
    mutationFn: (id) => post(`/api/cockpit/sessions/${e(id)}/kill`, {}),
    // Returned so the mutation stays pending until the list shows the ended session: no gap for a second click.
    onSettled: () => qc.invalidateQueries({ queryKey: sessionKeys.list }),
  });
}

/**
 * "Approve & run in a new session" (`plan`) and "Continue in a new session" (`fresh`): the work moves on to a new
 * session of the same agent in the same place. Resolves with the new session.
 */
export function useSplitSession(id: string) {
  const qc = useQueryClient();
  return useMutation<
    CockpitSession,
    Error,
    { reason: 'plan' | 'fresh'; askId?: string; execModel?: boolean }
  >({
    mutationFn: (body) => post(`/api/cockpit/sessions/${e(id)}/split`, body),
    onSettled: () => qc.invalidateQueries({ queryKey: sessionKeys.list }),
    // The plan card shows the error with what to do next (retry, approve here, chat).
    meta: { silentError: true },
  });
}

/**
 * "Go back to the earlier session", from either side of a split: the work returns to the session it moved on from.
 * Resolves with that session.
 */
export function useSplitBack(id: string) {
  const qc = useQueryClient();
  return useMutation<CockpitSession, Error, void>({
    mutationFn: () => post(`/api/cockpit/sessions/${e(id)}/split/back`, {}),
    onSettled: () => qc.invalidateQueries({ queryKey: sessionKeys.list }),
  });
}

export function useRunTargets(ws: string | null) {
  return useQuery({
    queryKey: sessionKeys.runTargets(ws ?? ''),
    queryFn: () => get<RunTargets>(`/api/cockpit/ws/${e(ws!)}/run-targets`),
    enabled: !!ws,
    staleTime: 30_000,
  });
}

export function useDevices(ws: string | null) {
  return useQuery({
    queryKey: sessionKeys.devices(ws ?? ''),
    queryFn: async () =>
      (await get<{ items: FlutterDevice[] }>(`/api/cockpit/ws/${e(ws!)}/devices`)).items,
    enabled: !!ws,
    staleTime: 15_000,
  });
}

export const launchEmulator = (ws: string, emu: string) =>
  post<{ ok: boolean }>(`/api/cockpit/ws/${e(ws)}/emulators/${e(emu)}/launch`, {});

const sid = (id: string) => encodeURIComponent(id);

/** Suggested-action queue: add a reply or command, cancel one, run past a hold, dismiss the last result. */
export function useActionQueue(sessionId: string) {
  const qc = useQueryClient();
  const done = { onSettled: () => void qc.invalidateQueries({ queryKey: sessionKeys.list }) };
  return {
    add: useMutation<
      ActionQueueView,
      Error,
      { kind: 'reply' | 'run'; label: string; body: string; mode?: 'acceptEdits' }
    >({
      mutationFn: (body) => post(`/api/cockpit/sessions/${sid(sessionId)}/queue`, body),
      ...done,
    }),
    cancel: useMutation<ActionQueueView, Error, string>({
      mutationFn: (item) => del(`/api/cockpit/sessions/${sid(sessionId)}/queue/${sid(item)}`),
      ...done,
    }),
    run: useMutation<ActionQueueView, Error, void>({
      mutationFn: () => post(`/api/cockpit/sessions/${sid(sessionId)}/queue/run`, {}),
      ...done,
    }),
    clearResult: useMutation<ActionQueueView, Error, void>({
      mutationFn: () => del(`/api/cockpit/sessions/${sid(sessionId)}/queue-result`),
      ...done,
    }),
  };
}
