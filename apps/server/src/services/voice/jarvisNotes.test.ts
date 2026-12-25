import { describe, expect, it } from 'vitest';
import { JARVIS_NOTES_STATE, JarvisNotes, normalizeNote, notesBlock } from './jarvisNotes';

function fakeConfig(rows: Record<string, unknown> = {}) {
  return {
    rows,
    getState: <T>(name: string) => rows[name] as T | undefined,
    setState: (name: string, value: unknown) => void (rows[name] = value),
  };
}

describe('JarvisNotes', () => {
  it('saves a note and bumps the version', () => {
    const cfg = fakeConfig();
    const notes = new JarvisNotes(cfg, () => 1);
    expect(notes.version()).toBe(0);
    const { note, created } = notes.save('  Always start chats in   Grill me ', 'said');
    expect(created).toBe(true);
    expect(note.text).toBe('Always start chats in Grill me');
    expect(notes.list()).toHaveLength(1);
    expect(notes.version()).toBe(1);
    expect(cfg.rows[JARVIS_NOTES_STATE]).toBeTruthy();
  });

  it('merges a note that reads the same instead of adding it', () => {
    const notes = new JarvisNotes(fakeConfig());
    const first = notes.save('Always start chats in Grill me.', 'said').note;
    const again = notes.save('always start chats in grill me', 'correction');
    expect(again.created).toBe(false);
    expect(again.note.id).toBe(first.id);
    expect(notes.list()).toHaveLength(1);
    expect(notes.list()[0]!.source).toBe('correction');
  });

  it('updates the note the model names with `replaces`', () => {
    const notes = new JarvisNotes(fakeConfig());
    const a = notes.save('Call me Abid', 'said').note;
    notes.save('Reply in Indonesian', 'said');
    const r = notes.save('Call me Mas Abid', 'correction', a.id);
    expect(r.created).toBe(false);
    expect(notes.list().map((n) => n.text)).toEqual(['Call me Mas Abid', 'Reply in Indonesian']);
  });

  it('keeps different notes apart', () => {
    const notes = new JarvisNotes(fakeConfig());
    notes.save('Start chats in Grill me', 'said');
    notes.save('Call me Abid', 'said');
    expect(notes.list()).toHaveLength(2);
  });

  it('rejects empty and overlong notes', () => {
    const notes = new JarvisNotes(fakeConfig());
    expect(() => notes.save('   ', 'said')).toThrow();
    expect(() => notes.save('x'.repeat(501), 'said')).toThrow();
  });

  it('forgets by id or by matching text', () => {
    const notes = new JarvisNotes(fakeConfig());
    const a = notes.save('Start chats in Grill me', 'said').note;
    notes.save('Call me Abid', 'said');
    expect(notes.remove({ text: 'grill me' })?.id).toBe(a.id);
    expect(notes.remove({ text: 'something unrelated entirely' })).toBeNull();
    const b = notes.list()[0]!;
    expect(notes.remove({ id: b.id })?.id).toBe(b.id);
    expect(notes.list()).toEqual([]);
  });

  it('edits a note in place', () => {
    const notes = new JarvisNotes(fakeConfig(), () => 5);
    const a = notes.save('Call me Abid', 'said').note;
    expect(notes.update(a.id, 'Call me Zak').text).toBe('Call me Zak');
    expect(() => notes.update('nope', 'x')).toThrow();
  });

  it('survives an unreadable row', () => {
    const notes = new JarvisNotes(fakeConfig({ [JARVIS_NOTES_STATE]: { notes: 'bad' } }));
    expect(notes.list()).toEqual([]);
  });

  it('formats the block for the chat', () => {
    expect(notesBlock([])).toBeNull();
    const notes = new JarvisNotes(fakeConfig());
    const a = notes.save('Call me Abid', 'said').note;
    expect(notesBlock(notes.list())).toBe(`1. Call me Abid (id ${a.id})`);
    expect(normalizeNote('Héllo,  World!')).toBe('hello world');
  });
});
