import { useMutation, useQueryClient } from '@tanstack/react-query';
import { post } from '@/lib/api';
import { buildKeys } from '@/lib/buildApi';
import { chatKeys } from '@/lib/chatApi';
import { sendInput, sessionKeys } from '@/lib/sessionApi';
import { isStoppable, type RunItem } from './runItems';

/**
 * Stop and Force stop, by kind of item:
 *  - agent: Stop ends the current turn; Force stop stops its process (SIGTERM, then SIGKILL) and keeps the chat, which
 *    resumes on the next message.
 *  - terminal or app: Stop sends Ctrl-C; Force stop ends the session.
 *  - AI build: both cancel the build.
 */
export type StopLevel = 'stop' | 'force';

const e = encodeURIComponent;
const CTRL_C = '\x03';

function stopOne(it: RunItem, level: StopLevel): Promise<unknown> {
  switch (it.kind) {
    case 'agent':
      return level === 'stop'
        ? sendInput(it.session.id, JSON.stringify({ type: 'interrupt' }))
        : post(`/api/cockpit/sessions/${e(it.session.id)}/pause`, {});
    case 'terminal':
      return level === 'stop'
        ? sendInput(it.session.id, CTRL_C)
        : post(`/api/cockpit/sessions/${e(it.session.id)}/kill`, {});
    case 'build':
      return post(`/api/builds/${e(it.build.job.id)}/cancel`, {});
    case 'buildChat':
      return Promise.resolve();
  }
}

/** Runs the level on every stoppable item, one call each; resolves with how many failed, then refreshes the lists. */
export function useStopItems() {
  const qc = useQueryClient();
  return useMutation<
    { failed: number; total: number },
    Error,
    { items: readonly RunItem[]; level: StopLevel }
  >({
    mutationFn: async ({ items, level }) => {
      const todo = items.filter(isStoppable);
      const out = await Promise.allSettled(todo.map((it) => stopOne(it, level)));
      return { failed: out.filter((r) => r.status === 'rejected').length, total: todo.length };
    },
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: sessionKeys.list }),
        qc.invalidateQueries({ queryKey: chatKeys.config }),
        qc.invalidateQueries({ queryKey: buildKeys.root }),
      ]),
  });
}
