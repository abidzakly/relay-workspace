import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CHAT_WORKSPACE_ID,
  type AgentReachInstallResult,
  type AgentReachStatus,
  type ChatConfigView,
  type ChatPickResult,
  type ChatProject,
  type ChatProjectCreate,
  type ChatSessionPatch,
  type ChatStart,
  type CockpitSession,
  type ConversationMode,
} from '@relay/shared';
import { del, get, patch, post, put } from './api';
import { sessionKeys, type SessionView } from './sessionApi';

/** Cockpit chats and projects. SSE `cockpit.changed {what:'chats'}` refreshes the config. */
export const chatKeys = {
  config: ['cockpit', 'chats', 'config'] as const,
  reach: ['cockpit', 'chats', 'agent-reach'] as const,
};

const e = encodeURIComponent;

export const isChat = (s: Pick<CockpitSession, 'workspaceId' | 'chat'>): boolean =>
  Boolean(s.chat) || s.workspaceId === CHAT_WORKSPACE_ID;

export function useChatConfig() {
  return useQuery({
    queryKey: chatKeys.config,
    queryFn: () => get<ChatConfigView>('/api/cockpit/chats/config'),
    staleTime: 30_000,
  });
}

function useInvalidateChats() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: chatKeys.config }),
      qc.invalidateQueries({ queryKey: sessionKeys.list }),
    ]);
}

export function useStartChat() {
  const qc = useQueryClient();
  const done = useInvalidateChats();
  return useMutation<CockpitSession, Error, ChatStart>({
    mutationFn: (b) => post('/api/cockpit/chats', b),
    onSuccess: (s) => {
      // In the list at once, so opening it never falls back to another chat while the list refetches.
      qc.setQueryData<SessionView[]>(sessionKeys.list, (list) =>
        list && !list.some((x) => x.id === s.id) ? [...list, { ...s, turn: null }] : list,
      );
      void done();
    },
  });
}

/** Deletes a chat: gone from the list at once, back if the server refuses. */
export function useDeleteChat() {
  const qc = useQueryClient();
  const done = useInvalidateChats();
  return useMutation<{ ok: boolean }, Error, string, { before: SessionView[] | undefined }>({
    meta: { successToast: 'toast.actions.chatDeleted' },
    mutationFn: (id) => post(`/api/cockpit/sessions/${e(id)}/kill`, {}),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: sessionKeys.list });
      const before = qc.getQueryData<SessionView[]>(sessionKeys.list);
      qc.setQueryData<SessionView[]>(sessionKeys.list, (list) => list?.filter((s) => s.id !== id));
      return { before };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.before) qc.setQueryData(sessionKeys.list, ctx.before);
    },
    onSettled: () => void done(),
  });
}

/** How the composer starts the agent: a session mode, or "Grill me" (Plan first, after an interview). */
export type ComposerMode = ConversationMode | 'grill';

/** The session mode a composer mode starts in: "Grill me" plans, so nothing changes before approval. */
export const sessionModeOf = (m: ComposerMode): ConversationMode => (m === 'grill' ? 'plan' : m);

/** Every new chat starts in Chat (read-only); the composer offers a switch when the work needs one. */
export const CHAT_START_MODE = 'ask' satisfies ComposerMode;

/** A chat with a patch applied, as the server will store it (shown at once, before the server answers). */
function patched(s: SessionView, p: ChatSessionPatch): SessionView {
  if (!s.chat) return p.title !== undefined ? { ...s, title: p.title, titleSource: 'user' } : s;
  const chat = { ...s.chat };
  if (p.pinned !== undefined) chat.pinned = p.pinned;
  if (p.projectId === null) delete chat.projectId;
  else if (p.projectId !== undefined) chat.projectId = p.projectId;
  if (p.title !== undefined) chat.titleSource = 'user';
  const ship =
    p.ship?.doneAt != null ? { prs: s.ship?.prs ?? [], ...s.ship, doneAt: p.ship.doneAt } : s.ship;
  return {
    ...s,
    ...(p.title !== undefined ? { title: p.title } : {}),
    chat,
    ...(p.ship ? { ship } : {}),
  };
}

export function useUpdateChat() {
  const qc = useQueryClient();
  const done = useInvalidateChats();
  return useMutation<
    CockpitSession,
    Error,
    { id: string; patch: ChatSessionPatch },
    { before: SessionView[] | undefined }
  >({
    mutationFn: ({ id, patch: p }) => patch(`/api/cockpit/sessions/${e(id)}`, p),
    onMutate: async ({ id, patch: p }) => {
      await qc.cancelQueries({ queryKey: sessionKeys.list });
      const before = qc.getQueryData<SessionView[]>(sessionKeys.list);
      qc.setQueryData<SessionView[]>(sessionKeys.list, (list) =>
        list?.map((s) => (s.id === id ? patched(s, p) : s)),
      );
      return { before };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.before) qc.setQueryData(sessionKeys.list, ctx.before);
    },
    onSettled: () => void done(),
  });
}

export function useCreateProject() {
  const done = useInvalidateChats();
  return useMutation<ChatProject, Error, ChatProjectCreate>({
    mutationFn: (b) => post('/api/cockpit/chats/projects', b),
    onSuccess: () => void done(),
  });
}

export function useRenameProject() {
  const done = useInvalidateChats();
  return useMutation<ChatProject, Error, { id: string; name: string }>({
    mutationFn: ({ id, name }) => patch(`/api/cockpit/chats/projects/${e(id)}`, { name }),
    onSettled: () => void done(),
  });
}

export function useRemoveProject() {
  const done = useInvalidateChats();
  return useMutation<{ ok: boolean }, Error, string>({
    mutationFn: (id) => del(`/api/cockpit/chats/projects/${e(id)}`),
    onSettled: () => void done(),
  });
}

export function usePickChatFolder() {
  return useMutation<ChatPickResult, Error, { start?: string }>({
    mutationFn: (b) => post('/api/cockpit/chats/pick-folder', b),
  });
}

export function useSaveChatHome() {
  const done = useInvalidateChats();
  return useMutation<{ home: string }, Error, string>({
    meta: { successToast: 'toast.saved' },
    mutationFn: (home) => put('/api/cockpit/chats/config', { home }),
    onSuccess: () => void done(),
  });
}

/** Agent Reach on the host: reads pasted links in Claude chats. */
export function useAgentReach() {
  return useQuery({
    queryKey: chatKeys.reach,
    queryFn: () => get<AgentReachStatus>('/api/cockpit/agent-reach'),
    staleTime: 60_000,
  });
}

export function useInstallAgentReach() {
  const qc = useQueryClient();
  return useMutation<AgentReachInstallResult, Error, void>({
    mutationFn: () => post('/api/cockpit/agent-reach/install', {}),
    onSuccess: (r) => qc.setQueryData(chatKeys.reach, r.status),
  });
}
