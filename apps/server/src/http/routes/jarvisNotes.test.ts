import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { installErrorHandling } from '../errors';
import { JarvisNotes } from '../../services/voice/jarvisNotes';
import { registerJarvisNotesRoutes } from './jarvisNotes';

function setup() {
  const rows: Record<string, unknown> = {};
  const notes = new JarvisNotes({
    getState: <T>(k: string) => rows[k] as T | undefined,
    setState: (k: string, v: unknown) => void (rows[k] = v),
  });
  const app = Fastify();
  installErrorHandling(app);
  registerJarvisNotesRoutes(app, notes);
  return { app, notes };
}

describe('Jarvis notes routes', () => {
  it('adds, lists, edits and deletes a note', async () => {
    const { app, notes } = setup();
    const add = await app.inject({
      method: 'POST',
      url: '/api/voice/notes',
      payload: { text: 'Call me Abid' },
    });
    expect(add.statusCode).toBe(200);
    const id = (add.json() as { note: { id: string } }).note.id;
    expect(notes.list()[0]).toMatchObject({ text: 'Call me Abid', source: 'settings' });

    const list = await app.inject({ method: 'GET', url: '/api/voice/notes' });
    expect((list.json() as { notes: unknown[] }).notes).toHaveLength(1);

    const edit = await app.inject({
      method: 'PUT',
      url: `/api/voice/notes/${id}`,
      payload: { text: 'Call me Zak' },
    });
    expect(edit.statusCode).toBe(200);
    expect(notes.list()[0]!.text).toBe('Call me Zak');

    expect((await app.inject({ method: 'DELETE', url: `/api/voice/notes/${id}` })).statusCode).toBe(
      200,
    );
    expect(notes.list()).toEqual([]);
  });

  it('refuses an empty note and an unknown id', async () => {
    const { app } = setup();
    const empty = await app.inject({
      method: 'POST',
      url: '/api/voice/notes',
      payload: { text: '  ' },
    });
    expect(empty.statusCode).toBeGreaterThanOrEqual(400);
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/api/voice/notes/nope',
          payload: { text: 'x' },
        })
      ).statusCode,
    ).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: '/api/voice/notes/nope' })).statusCode).toBe(
      404,
    );
  });
});
