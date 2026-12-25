import { create } from 'zustand';

/**
 * A command Jarvis was told to run in a chat (the user said yes by voice): kept until that chat's page takes it, which
 * fills and runs it like a suggested action's button.
 */
export const useVoiceRun = create<{
  bySession: Readonly<Record<string, string>>;
  push: (sessionId: string, command: string) => void;
  /** The command, once. */
  take: (sessionId: string) => string | null;
}>((set, get) => ({
  bySession: {},
  push: (sessionId, command) =>
    set((s) => ({ bySession: { ...s.bySession, [sessionId]: command } })),
  take: (sessionId) => {
    const c = get().bySession[sessionId];
    if (!c) return null;
    set((s) => {
      const { [sessionId]: _gone, ...rest } = s.bySession;
      return { bySession: rest };
    });
    return c;
  },
}));
