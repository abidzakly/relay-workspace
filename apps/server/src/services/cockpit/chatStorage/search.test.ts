import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { searchLog, searchSessions, snippetOf } from './search';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

const log = (...lines: object[]) => lines.map((l) => JSON.stringify(l)).join('\n') + '\n';

describe('searchLog', () => {
  it('finds your messages and the agent answers, case-insensitive, newest match as the snippet', () => {
    const r = searchLog(
      log(
        { k: 'user', text: 'Please fix the Login page', at: 1 },
        { k: 'tool', name: 'Bash', summary: 'login page grep', at: 2 },
        { k: 'text', text: 'I fixed the login PAGE redirect.', at: 3 },
      ),
      'login page',
    );
    expect(r).toEqual({ snippet: 'I fixed the login PAGE redirect.', count: 2 });
  });

  it('skips tool lines, deltas and broken lines', () => {
    const text = `${log({ k: 'tool', summary: 'deploy script', at: 1 }, { k: 'text_delta', text: 'deploy', at: 2 })}{not json deploy\n`;
    expect(searchLog(text, 'deploy')).toBeNull();
  });

  it('finds a text with quotes, which the raw line holds escaped', () => {
    const r = searchLog(log({ k: 'user', text: 'rename it to "Ship it"', at: 1 }), '"ship it"');
    expect(r?.count).toBe(1);
  });
});

describe('snippetOf', () => {
  it('cuts around the match on one line', () => {
    const text = `${'a '.repeat(60)}needle\n\nhere${' b'.repeat(60)}`;
    const s = snippetOf(text, text.indexOf('needle'), 6);
    expect(s.startsWith('…')).toBe(true);
    expect(s.endsWith('…')).toBe(true);
    expect(s).toContain('needle here');
  });
});

describe('searchSessions', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'relay-search-'));
    const put = (id: string, body: string, mtime: number) => {
      mkdirSync(join(dir, id));
      const p = join(dir, id, 'events.ndjson');
      writeFileSync(p, body);
      utimesSync(p, mtime, mtime);
    };
    put(A, log({ k: 'user', text: 'the invoice export is slow', at: 1 }), 1_000);
    put(B, log({ k: 'text', text: 'Invoice export fixed', at: 1 }), 2_000);
    put(C, log({ k: 'user', text: 'nothing here', at: 1 }), 3_000);
    mkdirSync(join(dir, 'not-a-session'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('lists the sessions that match, most recently written first', async () => {
    const r = await searchSessions(dir, 'invoice export');
    expect(r.partial).toBe(false);
    expect(r.items.map((x) => x.id)).toEqual([B, A]);
  });

  it('says partial when the size budget runs out', async () => {
    const r = await searchSessions(dir, 'invoice', {
      timeMs: 10_000,
      fileBytes: 1024,
      totalBytes: 60,
    });
    expect(r.partial).toBe(true);
  });

  it('reads nothing from a folder that is not there', async () => {
    expect(await searchSessions(join(dir, 'missing'), 'x y z')).toEqual({
      items: [],
      partial: false,
    });
  });
});
