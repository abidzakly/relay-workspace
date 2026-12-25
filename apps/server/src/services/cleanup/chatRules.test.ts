import { describe, expect, it } from 'vitest';
import type { ChatLeftover, ChatStorageItem } from '@relay/shared';
import { chatLeftoverCandidates, suggestChats } from './chatRules';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 100 * DAY;

const chat = (id: string, bytes: number, idleDays: number, busy = false): ChatStorageItem => ({
  id,
  title: id,
  chat: true,
  kind: 'claude',
  busy,
  lastActiveAt: NOW - idleDays * DAY,
  bytes,
  parts: { log: 0, attachments: 0, transcript: bytes },
  engine: 'claude',
  canSlim: true,
});

describe('suggestChats', () => {
  it('lists the 5 heaviest and the idle ones (oldest first, never a busy one)', () => {
    const chats = [
      chat('a', 10, 1),
      chat('b', 70, 1),
      chat('c', 60, 20),
      chat('d', 50, 1),
      chat('e', 40, 30),
      chat('f', 30, 1),
      chat('g', 20, 15, true),
      chat('h', 0, 40),
    ];
    const r = suggestChats(chats, NOW);
    expect(r.biggest).toEqual(['b', 'c', 'd', 'e', 'f']);
    expect(r.idle).toEqual(['h', 'e', 'c']);
  });
});

describe('chatLeftoverCandidates', () => {
  const item = (kind: 'transcript' | 'backup', ageDays: number): ChatLeftover => ({
    id: `${kind}:x${ageDays}`,
    kind,
    engine: 'claude',
    label: 'x',
    bytes: 5,
    mtimeMs: NOW - ageDays * DAY,
  });

  it('offers leftovers and backups as safe after 7 days', () => {
    const r = chatLeftoverCandidates(
      [item('transcript', 8), item('transcript', 6), item('backup', 7)],
      NOW,
    );
    expect(r.map((c) => [c.id, c.category, c.tier])).toEqual([
      ['chat:transcript:x8', 'transcripts', 'safe'],
      ['chat:backup:x7', 'slim-backups', 'safe'],
    ]);
    expect(r[0]!.action).toEqual({ on: 'chat-leftover', id: 'transcript:x8' });
  });
});
