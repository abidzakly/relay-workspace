import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ConfigStore } from '../../config/store';

/** Where a note came from: the user said "remember…", corrected Jarvis, or typed it in Settings. */
export const NoteSourceSchema = z.enum(['said', 'correction', 'settings']);
export type NoteSource = z.infer<typeof NoteSourceSchema>;

export const JarvisNoteSchema = z.object({
  id: z.string(),
  text: z.string(),
  source: NoteSourceSchema,
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type JarvisNote = z.infer<typeof JarvisNoteSchema>;

const StateSchema = z.object({
  version: z.number().int().default(0),
  notes: z.array(JarvisNoteSchema).default([]),
});
type State = z.infer<typeof StateSchema>;

/** The settings row holding the notes (no table: one JSON row). */
export const JARVIS_NOTES_STATE = 'voice.jarvisNotes';
/** One note is a sentence or two; the cap keeps a runaway model from filling the chat's first message. */
export const NOTE_MAX_CHARS = 500;

/** Lower case, no punctuation, single spaces: two notes that read the same compare equal. */
export function normalizeNote(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Share of words two notes have in common (Jaccard over word sets), 0..1. */
function overlap(a: string, b: string): number {
  const A = new Set(a.split(' ').filter(Boolean));
  const B = new Set(b.split(' ').filter(Boolean));
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both += 1;
  return both / (A.size + B.size - both);
}
/** Above this a new note is the same note said again: it replaces the old one. */
const SAME_NOTE = 0.85;

/**
 * What the user taught Jarvis ("always start chats in Grill me"). Kept outside Jarvis's chat, so a reset or a new tool
 * version keeps them; every new chat gets them in its first message. No limit: near-duplicates merge instead.
 */
export class JarvisNotes {
  constructor(
    private readonly config: Pick<ConfigStore, 'getState' | 'setState'>,
    private readonly now: () => number = Date.now,
  ) {}

  private read(): State {
    const parsed = StateSchema.safeParse(this.config.getState<unknown>(JARVIS_NOTES_STATE) ?? {});
    return parsed.success ? parsed.data : { version: 0, notes: [] };
  }
  private write(notes: JarvisNote[], prev: State): void {
    this.config.setState(JARVIS_NOTES_STATE, { version: prev.version + 1, notes });
  }

  /** Oldest first, the order they are given to the chat. */
  list(): JarvisNote[] {
    return this.read().notes;
  }
  /** Goes up on every change; Jarvis's chat compares it with the version it last saw. */
  version(): number {
    return this.read().version;
  }

  /**
   * Save a note. `replaces` = the id of the note this one updates (the model passes it from notes_list); a note that
   * reads (almost) like an existing one updates that one too. Returns the saved note and whether it was new.
   */
  save(
    rawText: string,
    source: NoteSource,
    replaces?: string,
  ): { note: JarvisNote; created: boolean } {
    const text = rawText.replace(/\s+/g, ' ').trim();
    if (!text) throw new Error('the note is empty');
    if (text.length > NOTE_MAX_CHARS) throw new Error('the note is too long');
    const s = this.read();
    const norm = normalizeNote(text);
    const target =
      (replaces ? s.notes.find((n) => n.id === replaces) : undefined) ??
      s.notes.find((n) => {
        const other = normalizeNote(n.text);
        return other === norm || overlap(other, norm) >= SAME_NOTE;
      });
    const at = this.now();
    if (target) {
      const note: JarvisNote = { ...target, text, source, updatedAt: at };
      this.write(
        s.notes.map((n) => (n.id === target.id ? note : n)),
        s,
      );
      return { note, created: false };
    }
    const note: JarvisNote = { id: randomUUID(), text, source, createdAt: at, updatedAt: at };
    this.write([...s.notes, note], s);
    return { note, created: true };
  }

  /** Change a note's text in place (Settings). */
  update(id: string, rawText: string): JarvisNote {
    const text = rawText.replace(/\s+/g, ' ').trim();
    if (!text) throw new Error('the note is empty');
    if (text.length > NOTE_MAX_CHARS) throw new Error('the note is too long');
    const s = this.read();
    const old = s.notes.find((n) => n.id === id);
    if (!old) throw new Error('no such note');
    const note: JarvisNote = { ...old, text, updatedAt: this.now() };
    this.write(
      s.notes.map((n) => (n.id === id ? note : n)),
      s,
    );
    return note;
  }

  /** Delete by id, or else the note whose text best matches `text` ("forget the Grill me note"). */
  remove(by: { id?: string; text?: string }): JarvisNote | null {
    const s = this.read();
    let hit = by.id ? s.notes.find((n) => n.id === by.id) : undefined;
    if (!hit && by.text?.trim()) {
      const want = normalizeNote(by.text);
      let best = 0;
      for (const n of s.notes) {
        const norm = normalizeNote(n.text);
        const score = norm.includes(want) ? 1 : overlap(norm, want);
        if (score > best) {
          best = score;
          hit = n;
        }
      }
      if (best < 0.3) hit = undefined;
    }
    if (!hit) return null;
    const gone = hit;
    this.write(
      s.notes.filter((n) => n.id !== gone.id),
      s,
    );
    return gone;
  }
}

/** The notes as the chat reads them: one numbered line each, or null when there are none. */
export function notesBlock(notes: readonly JarvisNote[]): string | null {
  if (!notes.length) return null;
  return notes.map((n, i) => `${i + 1}. ${n.text} (id ${n.id})`).join('\n');
}
