import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError, parseWith } from '../errors';
import { NOTE_MAX_CHARS, type JarvisNotes } from '../../services/voice/jarvisNotes';

const NoteBody = z.object({ text: z.string().trim().min(1).max(NOTE_MAX_CHARS) });
const IdParams = z.object({ id: z.string().min(1).max(80) });

/** What Jarvis remembers (Settings → Voice assistant): list, add, edit and delete the user's notes. */
export function registerJarvisNotesRoutes(app: FastifyInstance, notes: JarvisNotes): void {
  app.get('/api/voice/notes', async () => ({ notes: notes.list() }));

  app.post('/api/voice/notes', async (req) => {
    const { text } = parseWith(NoteBody, req.body);
    return notes.save(text, 'settings');
  });

  app.put('/api/voice/notes/:id', async (req) => {
    const { id } = parseWith(IdParams, req.params);
    const { text } = parseWith(NoteBody, req.body);
    if (!notes.list().some((n) => n.id === id)) throw new HttpError(404, 'no_note', 'No such note');
    return { note: notes.update(id, text) };
  });

  app.delete('/api/voice/notes/:id', async (req) => {
    const { id } = parseWith(IdParams, req.params);
    if (!notes.remove({ id })) throw new HttpError(404, 'no_note', 'No such note');
    return { ok: true };
  });
}
