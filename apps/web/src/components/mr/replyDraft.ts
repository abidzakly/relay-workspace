import { create } from 'zustand';

/**
 * A reply an AI suggestion put in a thread's reply box ("Send suggested reply", "Reply & resolve", "Ask reviewer"):
 * the box opens with it to edit, and nothing goes to GitLab until the user sends it. `resolveAfter`: the thread is
 * resolved once the reply is sent. `n` tells two fills of the same thread apart, so the box takes the new text.
 */
export interface ReplyDraft {
  body: string;
  resolveAfter: boolean;
  n: number;
}

export const useReplyDraft = create<{
  byThread: Readonly<Record<string, ReplyDraft>>;
  fill: (discussionId: string, body: string, resolveAfter?: boolean) => void;
  clear: (discussionId: string) => void;
}>((set) => ({
  byThread: {},
  fill: (discussionId, body, resolveAfter = false) =>
    set((s) => ({
      byThread: {
        ...s.byThread,
        [discussionId]: { body, resolveAfter, n: (s.byThread[discussionId]?.n ?? 0) + 1 },
      },
    })),
  clear: (discussionId) =>
    set((s) => {
      if (!s.byThread[discussionId]) return s;
      const { [discussionId]: _gone, ...rest } = s.byThread;
      return { byThread: rest };
    }),
}));
