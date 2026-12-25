import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ChatSessionPatch } from '@relay/shared';
import { patch, post } from './api';
import { chatKeys } from './chatApi';
import { sessionKeys } from './sessionApi';

/** One change for many Cockpit sessions at once (the sidebar's bulk bar). Each id is its own call. */
export type BulkOp =
  | { kind: 'patch'; patch: ChatSessionPatch }
  | { kind: 'renameAi' }
  | { kind: 'pause' }
  /** Ends the session; for a chat this is Delete. */
  | { kind: 'end' };

const e = encodeURIComponent;

function runOne(id: string, op: BulkOp): Promise<unknown> {
  switch (op.kind) {
    case 'patch':
      return patch(`/api/cockpit/sessions/${e(id)}`, op.patch);
    case 'renameAi':
      return post(`/api/cockpit/sessions/${e(id)}/rename-ai`, {});
    case 'pause':
      return post(`/api/cockpit/sessions/${e(id)}/pause`, {});
    case 'end':
      return post(`/api/cockpit/sessions/${e(id)}/kill`, {});
  }
}

/** Runs `op` on every id; resolves with how many failed (the rest are done), then refreshes the lists. */
export function useBulkSessions() {
  const qc = useQueryClient();
  return useMutation<
    { failed: number; total: number },
    Error,
    { ids: readonly string[]; op: BulkOp }
  >({
    mutationFn: async ({ ids, op }) => {
      const out = await Promise.allSettled(ids.map((id) => runOne(id, op)));
      return { failed: out.filter((r) => r.status === 'rejected').length, total: ids.length };
    },
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: chatKeys.config }),
        qc.invalidateQueries({ queryKey: sessionKeys.list }),
      ]),
  });
}
