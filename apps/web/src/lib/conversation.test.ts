import type { ConversationEvent } from '@relay/shared';
import { describe, expect, it } from 'vitest';
import { EMPTY_DOC, foldEvent, splitEvents, viewOf } from './conversation';

const fold = (events: ConversationEvent[]) => events.reduce(foldEvent, EMPTY_DOC);

describe('foldEvent', () => {
  it('groups consecutive tools and marks their results', () => {
    const d = fold([
      { k: 'tool', id: 'a', name: 'Read', summary: 'Read a' },
      { k: 'tool', id: 'b', name: 'Bash', summary: 'Ran b' },
      { k: 'tool_done', id: 'b', ok: false, output: 'boom' },
    ]);
    expect(d.items).toHaveLength(1);
    expect(d.items[0]).toMatchObject({
      kind: 'tools',
      tools: [
        { id: 'a', state: 'running' },
        { id: 'b', state: 'error', output: 'boom' },
      ],
    });
  });
  it('closes an ask when it is answered, keeping its place', () => {
    const d = fold([
      {
        k: 'ask',
        id: 'r',
        ask: 'plan',
        tool: 'ExitPlanMode',
        summary: 's',
        detail: null,
        plan: '# P',
        questions: [],
        canRemember: false,
      },
      { k: 'text', text: 'after' },
      { k: 'ask_done', id: 'r', outcome: 'approved' },
      { k: 'mode', mode: 'acceptEdits' },
    ]);
    expect(d.items[0]).toMatchObject({ kind: 'ask', ask: { plan: '# P', outcome: 'approved' } });
    expect(d.mode).toBe('acceptEdits');
  });
  it('only a stopped or failed turn adds a line', () => {
    expect(fold([{ k: 'turn', outcome: 'done' }]).items).toEqual([]);
    expect(fold([{ k: 'turn', outcome: 'failed', message: 'Not logged in' }]).items).toEqual([
      { kind: 'notice', level: 'error', text: 'Not logged in' },
    ]);
  });
});

describe('splitEvents', () => {
  it('keeps an unfinished line for the next chunk and drops a cut-off one', () => {
    const r = splitEvents('xx"}\n{"k":"text","text":"hi"}\n{"k":"te');
    expect(r.events).toEqual([{ k: 'text', text: 'hi' }]);
    expect(r.rest).toBe('{"k":"te');
  });
});

describe('viewOf (prompt versions)', () => {
  const stream = (events: ConversationEvent[]) => ({
    doc: fold(events),
    chunks: [events],
    branched: events.some((e) => e.k === 'branch'),
    truncated: false,
  });
  const log: ConversationEvent[] = [
    { k: 'user', text: 'first' },
    { k: 'text', text: 'reply one' },
    { k: 'turn', outcome: 'done' },
    { k: 'branch', turn: 1, version: 2, of: 2 },
    { k: 'user', text: 'first, edited' },
    { k: 'text', text: 'reply two' },
    { k: 'turn', outcome: 'done' },
  ];
  const texts = (events: ConversationEvent[]) =>
    viewOf(stream(events)).doc.items.map((it) => ('text' in it ? it.text : it.kind));

  it('shows the whole log while nothing was edited, each message version 1 of 1', () => {
    const v = viewOf(stream(log.slice(0, 3)));
    expect(v.doc.items.map((it) => it.kind)).toEqual(['user', 'text']);
    expect(v.versions.turns.map((x) => [x.version, x.of])).toEqual([[1, 1]]);
  });

  it('shows the edited version with its own reply', () => {
    expect(texts(log)).toEqual(['first, edited', 'reply two']);
    expect(viewOf(stream(log)).versions.turns.map((x) => [x.version, x.of])).toEqual([[2, 2]]);
  });

  it('switching back shows the first version and its reply again', () => {
    const back: ConversationEvent[] = [...log, { k: 'branch', turn: 1, version: 1, of: 2 }];
    expect(texts(back)).toEqual(['first', 'reply one']);
    const v = viewOf(stream(back));
    expect(v.versions.turns.map((x) => [x.version, x.of])).toEqual([[1, 2]]);
    expect(v.versions.afterSwitch).toBe(true);
  });
});

describe('reply authorship', () => {
  it("stamps the turn's last reply with the model and effort when the turn ends", () => {
    const d = fold([
      { k: 'model', model: 'claude-opus-5-5' },
      { k: 'user', text: 'hi', at: 1 },
      { k: 'text', text: 'first', at: 2 },
      { k: 'tool', id: 't', name: 'Read', summary: 'Read a' },
      { k: 'text', text: 'second', at: 3 },
      { k: 'turn', outcome: 'done', at: 4 },
      { k: 'model', model: 'claude-sonnet-5-5', effort: 'high' },
      { k: 'user', text: 'go', at: 5 },
      { k: 'text', text: 'third', at: 6 },
      { k: 'turn', outcome: 'done', at: 7 },
    ]);
    const texts = d.items.filter((i) => i.kind === 'text');
    expect(texts.map((i) => i.by)).toEqual([
      undefined,
      { agent: null, model: 'claude-opus-5-5', at: 4 },
      { agent: null, model: 'claude-sonnet-5-5', effort: 'high', at: 7 },
    ]);
  });
  it('names the agent before and after a handoff', () => {
    const from = { kind: 'claude' as const, id: 'claude:a', label: 'Work' };
    const to = { kind: 'codex' as const, label: 'Codex' };
    const d = fold([
      { k: 'model', model: 'claude-opus-5-5', effort: 'high' },
      { k: 'user', text: 'hi' },
      { k: 'text', text: 'one' },
      { k: 'turn', outcome: 'done' },
      { k: 'handoff', from, to, reason: 'limit', resumed: false },
      { k: 'model', model: 'gpt-5' },
      { k: 'user', text: 'more' },
      { k: 'text', text: 'two' },
      { k: 'turn', outcome: 'done' },
    ]);
    const texts = d.items.filter((i) => i.kind === 'text');
    expect(texts.map((i) => i.by)).toEqual([
      { agent: from, model: 'claude-opus-5-5', effort: 'high' },
      { agent: to, model: 'gpt-5' },
    ]);
  });
});
