import { describe, expect, it } from 'vitest';
import {
  SLIM_PLACEHOLDER,
  Tally,
  isClaudePrompt,
  oldAttachmentGroups,
  slimClaude,
  tallyClaude,
  tallyEvents,
} from './parse';

const img = (data: string) => ({
  type: 'image',
  source: { type: 'base64', media_type: 'image/png', data },
});
const prompt = (text: string, extra: object[] = []) =>
  JSON.stringify({
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text }, ...extra] },
  });
const toolUse = (id: string, name: string) =>
  JSON.stringify({
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input: {} }] },
  });
const toolResult = (id: string, content: object[], extra: object = {}) =>
  JSON.stringify({
    type: 'user',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] },
    ...extra,
  });
const reply = (text: string) =>
  JSON.stringify({
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'text', text }] },
  });

describe('isClaudePrompt', () => {
  it('counts a written prompt, not a tool result or meta line', () => {
    expect(isClaudePrompt(JSON.parse(prompt('hi')))).toBe(true);
    expect(isClaudePrompt(JSON.parse(toolResult('t1', [{ type: 'text', text: 'x' }])))).toBe(false);
    expect(isClaudePrompt({ ...JSON.parse(prompt('x')), isMeta: true })).toBe(false);
    expect(
      isClaudePrompt({ type: 'user', message: { role: 'user', content: 'plain string prompt' } }),
    ).toBe(true);
  });
});

describe('tallyClaude', () => {
  it('splits images, tool output, tool calls and text, naming the tool', () => {
    const big = 'A'.repeat(50_000);
    const text = [
      prompt('look at this', [img('B'.repeat(2_000))]),
      toolUse('t1', 'Read'),
      toolResult('t1', [img(big)], { toolUseResult: { file: { base64: big } } }),
      toolUse('t2', 'Bash'),
      toolResult('t2', [{ type: 'text', text: 'x'.repeat(5_000) }]),
      reply('done'),
      JSON.stringify({ type: 'summary', summary: 's' }),
    ].join('\n');
    const t = new Tally();
    tallyClaude(text, t);
    const cat = Object.fromEntries(t.categories().map((c) => [c.key, c.bytes]));
    expect(cat.images).toBeGreaterThan(100_000);
    expect(cat.tool_output).toBeGreaterThan(5_000);
    expect(cat.tool_calls).toBeGreaterThan(0);
    expect(cat.agent_text).toBeGreaterThan(0);
    expect(cat.user_text).toBeGreaterThan(0);
    expect(cat.other).toBeGreaterThan(0);
    const top = t.heaviest()[0]!;
    expect(top.key).toBe('images');
    expect(top.label).toMatch(/^Read /);
    expect(top.turn).toBe(1);
    // Every byte is counted once.
    const sum = t.categories().reduce((n, c) => n + c.bytes, 0);
    expect(sum).toBe(Buffer.byteLength(text) + 1);
  });
});

describe('tallyEvents', () => {
  it('buckets Relay events by kind and names tool output by its call', () => {
    const text = [
      JSON.stringify({ k: 'user', text: 'go' }),
      JSON.stringify({ k: 'tool', id: 'a', name: 'Bash', summary: 'ls' }),
      JSON.stringify({ k: 'tool_done', id: 'a', ok: true, output: 'o'.repeat(900) }),
      JSON.stringify({ k: 'text', text: 'ok' }),
      JSON.stringify({ k: 'ask', id: 'q', questions: [] }),
      JSON.stringify({ k: 'model', model: 'm' }),
    ].join('\n');
    const t = new Tally();
    tallyEvents(text, t);
    const keys = t.categories().map((c) => c.key);
    expect(keys[0]).toBe('tool_output');
    expect(new Set(keys)).toEqual(
      new Set(['tool_output', 'tool_calls', 'agent_text', 'user_text', 'asks', 'other']),
    );
    expect(t.heaviest()[0]).toMatchObject({ key: 'tool_output', label: 'Bash', turn: 1 });
  });
});

describe('slimClaude', () => {
  const lines = (n: number) => {
    const out: string[] = [];
    for (let i = 1; i <= n; i++) {
      out.push(prompt(`p${i}`, [img(`IMG${i}`.repeat(100))]));
      out.push(toolUse(`t${i}`, 'Read'));
      out.push(
        toolResult(`t${i}`, [img(`R${i}`.repeat(100))], {
          toolUseResult: { file: { base64: `F${i}` } },
        }),
      );
      out.push(reply(`answer ${i}`));
    }
    return out.join('\n') + '\n';
  };

  it('leaves a short chat alone', () => {
    const text = lines(3);
    expect(slimClaude(text, 10)).toEqual({ text, images: 0, changed: false });
  });

  it('removes images of every prompt but the last N and keeps the text', () => {
    const text = lines(12);
    const r = slimClaude(text, 10);
    expect(r.changed).toBe(true);
    // Prompts 1 and 2: pasted image, tool image, Read base64 = 3 each.
    expect(r.images).toBe(6);
    expect(r.text.length).toBeLessThan(text.length);
    expect(r.text).not.toContain('IMG1IMG1');
    expect(r.text).not.toContain('R2R2');
    expect(r.text).toContain('IMG3IMG3');
    expect(r.text).toContain(SLIM_PLACEHOLDER);
    // Still one valid JSON object per line, same count, same order.
    const before = text.split('\n');
    const after = r.text.split('\n');
    expect(after).toHaveLength(before.length);
    for (const l of after) if (l) expect(() => JSON.parse(l)).not.toThrow();
    expect(JSON.parse(after[0]!).message.content[0].text).toBe('p1');
    // Untouched lines stay byte-equal.
    expect(after[1]).toBe(before[1]);
    expect(after.slice(8)).toEqual(before.slice(8));
  });
});

describe('oldAttachmentGroups', () => {
  it('picks groups only older prompts name', () => {
    const ev = (text: string) => JSON.stringify({ k: 'user', text });
    const events = [
      ev('see /x/attachments/aaa/user-1.png'),
      ev('and /x/attachments/bbb/user-2.png'),
      ev('again /x/attachments/bbb/user-3.png'),
      ev('no files'),
    ].join('\n');
    expect(oldAttachmentGroups(events, ['aaa', 'bbb', 'ccc'], 2)).toEqual(['aaa']);
  });
});
