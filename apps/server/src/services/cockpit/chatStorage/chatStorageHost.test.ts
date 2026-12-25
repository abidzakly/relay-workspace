import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CockpitSession } from '@relay/shared';
import type { PersistedSpec } from '../sessionStore';
import { ChatStorageHost, type ChatSubject } from './chatStorageHost';
import { claudeSlug, cursorHash, type TranscriptRoots } from './transcripts';

const ID = '11111111-2222-3333-4444-555555555555';
const OTHER = '99999999-2222-3333-4444-555555555555';

let root: string;
let sessionsDir: string;
let roots: TranscriptRoots;
let subjects: ChatSubject[];
let killed: string[];

const info = (id: string, patch: Partial<CockpitSession> = {}): CockpitSession =>
  ({
    id,
    workspaceId: 'chat',
    kind: 'claude',
    title: 'A chat',
    state: 'exited',
    waiting: false,
    exitCode: null,
    startedAt: 1,
    lastOutputAt: 2,
    cols: 80,
    rows: 24,
    chat: { dir: '/tmp/x' },
    ...patch,
  }) as CockpitSession;

const spec = (resumeId: string): PersistedSpec => ({
  cwd: '/tmp/x',
  wsId: 'chat',
  kind: 'claude',
  resumeId,
});

const promptLine = (i: number, data: string) =>
  JSON.stringify({
    type: 'user',
    message: {
      role: 'user',
      content: [
        { type: 'text', text: `p${i}` },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data } },
      ],
    },
  });

function host() {
  return new ChatStorageHost({
    sessionsDir,
    subjects: () => subjects,
    kill: (id) => {
      killed.push(id);
      subjects = subjects.filter((s) => s.info.id !== id);
      rmSync(join(sessionsDir, id), { recursive: true, force: true });
    },
    roots: () => Promise.resolve(roots),
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'chat-storage-'));
  sessionsDir = join(root, 'data', 'cockpit-sessions');
  roots = {
    claude: [
      { dir: join(root, 'home', '.claude'), relay: false },
      { dir: join(root, 'accounts', 'claude__a', 'claude'), relay: true },
    ],
    cursor: [
      { home: join(root, 'home'), relay: false },
      { home: join(root, 'accounts', 'cursor__b', 'home'), relay: true },
    ],
    codex: [],
  };
  subjects = [{ info: info(ID), spec: spec('resume-aaa') }];
  killed = [];
  // Relay's copy.
  mkdirSync(join(sessionsDir, ID, 'attachments', 'g1'), { recursive: true });
  writeFileSync(
    join(sessionsDir, ID, 'events.ndjson'),
    '{"k":"user","text":"hi /attachments/g1/a.png"}\n',
  );
  writeFileSync(join(sessionsDir, ID, 'attachments', 'g1', 'a.png'), 'x'.repeat(1000));
  // Its transcript, in an account folder, 12 prompts with an image each.
  const proj = join(root, 'accounts', 'claude__a', 'claude', 'projects', '-tmp-x');
  mkdirSync(proj, { recursive: true });
  const lines = Array.from({ length: 12 }, (_, i) => promptLine(i + 1, 'I'.repeat(10_000)));
  writeFileSync(join(proj, 'resume-aaa.jsonl'), lines.join('\n') + '\n');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('ChatStorageHost', () => {
  it('sizes a chat: log, files and transcript', async () => {
    const { chats } = (await host().run({ op: 'sizes' })) as {
      chats: {
        bytes: number;
        parts: { transcript: number; attachments: number };
        engine: string;
        canSlim: boolean;
      }[];
    };
    expect(chats).toHaveLength(1);
    expect(chats[0]!.parts.attachments).toBe(1000);
    expect(chats[0]!.parts.transcript).toBeGreaterThan(120_000);
    expect(chats[0]!.engine).toBe('claude');
    expect(chats[0]!.canSlim).toBe(true);
  });

  it('explains the size: images lead', async () => {
    const b = await host().breakdown(ID);
    expect(b.categories[0]!.key).toBe('images');
    expect(b.heaviest[0]!.key).toBe('images');
  });

  it('slims old images after a backup, and refuses while a turn runs', async () => {
    const h = host();
    const file = join(
      root,
      'accounts',
      'claude__a',
      'claude',
      'projects',
      '-tmp-x',
      'resume-aaa.jsonl',
    );
    const before = readFileSync(file, 'utf8');
    const r = await h.slim(ID);
    expect(r.images).toBe(2);
    expect(r.bytesAfter).toBeLessThan(r.bytesBefore);
    expect(readFileSync(file, 'utf8').length).toBeLessThan(before.length);
    const backups = readdirSync(h.backupsDir);
    expect(backups).toHaveLength(1);
    expect(readFileSync(join(h.backupsDir, backups[0]!), 'utf8')).toBe(before);

    subjects = [{ info: info(ID, { state: 'running', waiting: false }), spec: spec('resume-aaa') }];
    await expect(host().slim(ID)).rejects.toMatchObject({ code: 'chat_busy' });
  });

  it('deletes the chat and its transcript; the backups folder and others stay', async () => {
    const r = await host().remove(ID);
    expect(killed).toEqual([ID]);
    expect(r.bytes).toBeGreaterThan(120_000);
    expect(
      existsSync(
        join(root, 'accounts', 'claude__a', 'claude', 'projects', '-tmp-x', 'resume-aaa.jsonl'),
      ),
    ).toBe(false);
  });

  it('lists only Relay-made transcripts nobody uses, and removes only those', async () => {
    const chatHome = join(root, 'Relay');
    mkdirSync(join(chatHome, 'chats', '2026-12-10-abc'), { recursive: true });
    // Default ~/.claude: one chat-home transcript (Relay's), one of the user's own project (never listed).
    const def = join(root, 'home', '.claude', 'projects');
    mkdirSync(join(def, claudeSlug(join(chatHome, 'chats', '2026-12-10-abc'))), {
      recursive: true,
    });
    mkdirSync(join(def, '-Users-me-own-project'), { recursive: true });
    writeFileSync(
      join(def, claudeSlug(join(chatHome, 'chats', '2026-12-10-abc')), 'old-chat-1.jsonl'),
      '{}\n',
    );
    writeFileSync(join(def, '-Users-me-own-project', 'mine-123.jsonl'), '{}\n');
    // Account folder: an ended chat's transcript besides the one in use.
    writeFileSync(
      join(root, 'accounts', 'claude__a', 'claude', 'projects', '-tmp-x', 'ended-1.jsonl'),
      '{}\n',
    );
    // Cursor: an account chat (Relay's), a default chat of the chat home (Relay's), a default chat elsewhere (not).
    mkdirSync(join(root, 'accounts', 'cursor__b', 'home', '.cursor', 'chats', 'h1', 'cur-ended'), {
      recursive: true,
    });
    mkdirSync(
      join(
        root,
        'home',
        '.cursor',
        'chats',
        cursorHash(join(chatHome, 'chats', '2026-12-10-abc')),
        'cur-home',
      ),
      { recursive: true },
    );
    mkdirSync(join(root, 'home', '.cursor', 'chats', 'elsewhere', 'cur-mine'), { recursive: true });

    const h = host();
    const { items } = (await h.run({ op: 'leftovers', chatHome })) as {
      items: { id: string; label: string }[];
    };
    const labels = items.map((i) => i.label).sort();
    expect(labels).toEqual(
      [
        '-tmp-x/ended-1.jsonl',
        `${claudeSlug(join(chatHome, 'chats', '2026-12-10-abc'))}/old-chat-1.jsonl`,
        'h1/cur-ended',
        `${cursorHash(join(chatHome, 'chats', '2026-12-10-abc'))}/cur-home`,
      ].sort(),
    );
    expect(labels.join()).not.toContain('resume-aaa');
    expect(labels.join()).not.toContain('mine-123');

    const ended = items.find((i) => i.label === '-tmp-x/ended-1.jsonl')!;
    const r = await h.removeLeftovers(chatHome, [ended.id, 'transcript:/etc/passwd']);
    expect(r.removed).toEqual([ended.id]);
    expect(r.failed).toEqual([{ item: 'transcript:/etc/passwd', reason: 'No longer a leftover' }]);
    expect(
      existsSync(
        join(root, 'accounts', 'claude__a', 'claude', 'projects', '-tmp-x', 'ended-1.jsonl'),
      ),
    ).toBe(false);
    expect(existsSync(join(def, '-Users-me-own-project', 'mine-123.jsonl'))).toBe(true);
  });

  it('refuses an unknown chat', async () => {
    await expect(host().breakdown(OTHER)).rejects.toMatchObject({ code: 'session_not_found' });
  });
});
