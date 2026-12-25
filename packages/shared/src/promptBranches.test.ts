import { describe, expect, it } from 'vitest';
import type { ConversationEvent } from './cockpit';
import {
  activePath,
  buildBranches,
  contextBefore,
  pathThread,
  turnAt,
  withoutEditBrief,
} from './promptBranches';

const user = (text: string): ConversationEvent => ({ k: 'user', text });
const text = (t: string): ConversationEvent => ({ k: 'text', text: t });
const done = (msg?: string): ConversationEvent => ({
  k: 'turn',
  outcome: 'done',
  ...(msg ? { msg } : {}),
});
const texts = (events: ConversationEvent[]) =>
  events.flatMap((e) => (e.k === 'user' || e.k === 'text' ? [e.text] : []));

const base: ConversationEvent[] = [
  { k: 'mode', mode: 'plan' },
  { k: 'checkpoint', n: 1, head: null },
  user('one'),
  { k: 'thread', kind: 'claude', id: 'A' },
  text('reply one'),
  done('m1'),
  { k: 'checkpoint', n: 2, head: null },
  user('two'),
  text('reply two'),
  done('m2'),
];

describe('buildBranches', () => {
  it('reads a log without branches as one path', () => {
    const tree = buildBranches(base);
    const p = activePath(tree);
    expect(texts(p.events)).toEqual(['one', 'reply one', 'two', 'reply two']);
    expect(p.turns).toEqual([
      { version: 1, of: 1, start: { n: 1, head: null } },
      { version: 1, of: 1, start: { n: 2, head: null } },
    ]);
    expect(tree.branched).toBe(false);
    expect(pathThread(tree)).toEqual({ kind: 'claude', id: 'A' });
  });

  it('an edit starts a new version of that prompt, and its replies follow it', () => {
    const tree = buildBranches([
      ...base,
      { k: 'checkpoint', n: 3, head: null, end: true },
      { k: 'branch', turn: 2, version: 2, of: 2 },
      { k: 'checkpoint', n: 4, head: null },
      user('two, edited'),
      { k: 'thread', kind: 'claude', id: 'B' },
      text('reply edited'),
      done('m3'),
    ]);
    const p = activePath(tree);
    expect(texts(p.events)).toEqual(['one', 'reply one', 'two, edited', 'reply edited']);
    expect(p.turns[1]).toEqual({ version: 2, of: 2, start: { n: 4, head: null } });
    expect(pathThread(tree)).toEqual({ kind: 'claude', id: 'B' });
    // The version left behind keeps how it left the files.
    expect(turnAt(tree, 2)!.versions[0]!.end).toEqual({ n: 3, head: null });
  });

  it('a switch shows the earlier version again, and the next prompt continues it', () => {
    const tree = buildBranches([
      ...base,
      { k: 'branch', turn: 2, version: 2, of: 2 },
      user('two, edited'),
      { k: 'thread', kind: 'claude', id: 'B' },
      text('reply edited'),
      { k: 'branch', turn: 2, version: 1, of: 2 },
    ]);
    expect(tree.afterSwitch).toBe(true);
    expect(texts(activePath(tree).events)).toEqual(['one', 'reply one', 'two', 'reply two']);
    expect(pathThread(tree)).toEqual({ kind: 'claude', id: 'A' });
    const after = buildBranches([
      ...base,
      { k: 'branch', turn: 2, version: 2, of: 2 },
      user('two, edited'),
      { k: 'branch', turn: 2, version: 1, of: 2 },
      user('three'),
      text('reply three'),
    ]);
    expect(after.afterSwitch).toBe(false);
    const p = activePath(after);
    expect(texts(p.events)).toEqual([
      'one',
      'reply one',
      'two',
      'reply two',
      'three',
      'reply three',
    ]);
    expect(p.turns.map((t) => `${t.version}/${t.of}`)).toEqual(['1/1', '1/2', '1/1']);
    // Back to the edit: its own path, without "three".
    const back = buildBranches([
      ...base,
      { k: 'branch', turn: 2, version: 2, of: 2 },
      user('two, edited'),
      { k: 'branch', turn: 2, version: 1, of: 2 },
      user('three'),
      { k: 'branch', turn: 2, version: 2, of: 2 },
    ]);
    expect(texts(activePath(back).events)).toEqual(['one', 'reply one', 'two, edited']);
  });

  it('edits nest: a later prompt of an edited version has versions of its own', () => {
    const tree = buildBranches([
      ...base,
      { k: 'branch', turn: 1, version: 2, of: 2 },
      user('one b'),
      text('reply b'),
      user('two b'),
      { k: 'branch', turn: 2, version: 2, of: 2 },
      user('two c'),
    ]);
    const p = activePath(tree);
    expect(texts(p.events)).toEqual(['one b', 'reply b', 'two c']);
    expect(p.turns.map((t) => `${t.version}/${t.of}`)).toEqual(['2/2', '2/2']);
    // The first version of prompt 1 still has its own prompt 2, untouched.
    expect(texts(turnAt(tree, 1)!.versions[0]!.next!.versions[0]!.events)).toEqual([
      'two',
      'reply two',
    ]);
  });

  it('what the agent knew before a prompt: earlier events, thread and fork point', () => {
    const tree = buildBranches(base);
    const ctx = contextBefore(tree, 2);
    expect(texts(ctx.events)).toEqual(['one', 'reply one']);
    expect(ctx.thread).toEqual({ kind: 'claude', id: 'A' });
    expect(ctx.msg).toBe('m1');
    expect(contextBefore(tree, 1)).toMatchObject({ thread: null, msg: null });
  });
});

describe('withoutEditBrief', () => {
  it('drops the brief an edit put in front of the prompt', () => {
    expect(withoutEditBrief('[Relay edit] earlier talk\n\n---\n\nhello')).toBe('hello');
    expect(withoutEditBrief('hello\n\n---\n\nthere')).toBe('hello\n\n---\n\nthere');
  });
});
