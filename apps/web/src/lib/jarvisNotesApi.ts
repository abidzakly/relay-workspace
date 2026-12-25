import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, post, put } from './api';

/** One thing the user taught Jarvis (`apps/server/src/services/voice/jarvisNotes.ts`). */
export interface JarvisNote {
  id: string;
  text: string;
  source: 'said' | 'correction' | 'settings';
  createdAt: number;
  updatedAt: number;
}

export const jarvisNotesKey = ['voice', 'notes'] as const;

export function useJarvisNotes() {
  return useQuery({
    queryKey: jarvisNotesKey,
    queryFn: () => get<{ notes: JarvisNote[] }>('/api/voice/notes'),
  });
}

function useNotesMutation<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => void qc.invalidateQueries({ queryKey: jarvisNotesKey }),
  });
}

export const useAddJarvisNote = () =>
  useNotesMutation((text: string) => post<{ note: JarvisNote }>('/api/voice/notes', { text }));
export const useEditJarvisNote = () =>
  useNotesMutation((v: { id: string; text: string }) =>
    put<{ note: JarvisNote }>(`/api/voice/notes/${encodeURIComponent(v.id)}`, { text: v.text }),
  );
export const useDeleteJarvisNote = () =>
  useNotesMutation((id: string) => del(`/api/voice/notes/${encodeURIComponent(id)}`));
