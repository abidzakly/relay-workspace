import { describe, expect, it } from 'vitest';
import {
  builtinIntent,
  isRiskyCommand,
  parseRelayActions,
  relayActionsInstruction,
} from './relayActions';

const block = (json: string) => `Done.\n\n\`\`\`relay-actions\n${json}\n\`\`\``;

describe('parseRelayActions', () => {
  it('reads each kind and strips the block', () => {
    const r = parseRelayActions(
      block(
        JSON.stringify({
          actions: [
            { kind: 'reply', label: 'Fix warnings', text: 'Fix the warnings.' },
            { kind: 'run', label: 'Analyze', command: 'dart analyze lib/' },
            { kind: 'page', label: 'Pipelines', path: '/pipelines' },
            { kind: 'file', label: 'Conflict', path: 'lib/x.dart', line: 4 },
          ],
        }),
      ),
    );
    expect(r.rest).toBe('Done.');
    expect(r.actions.map((a) => a.kind)).toEqual(['reply', 'run', 'page', 'file']);
    expect(r.actions[3]).toEqual({ kind: 'file', label: 'Conflict', path: 'lib/x.dart', line: 4 });
  });

  it('keeps at most 4, drops duplicates and invalid ones', () => {
    const list = [
      { kind: 'reply', label: 'A', text: 'a' },
      { kind: 'reply', label: 'A', text: 'again' },
      { kind: 'reply', label: 'No text' },
      { kind: 'link', label: 'Http', url: 'http://x.test' },
      { kind: 'link', label: 'Js', url: 'javascript:alert(1)' },
      { kind: 'page', label: 'Ext', path: '//evil.test' },
      { kind: 'file', label: 'Up', path: '../secret' },
      { kind: 'file', label: 'Abs', path: '/etc/passwd' },
      { kind: 'run', label: 'Two lines', command: 'ls\nrm -rf x' },
      { kind: 'shell', label: 'Unknown', command: 'ls' },
      { kind: 'reply', label: 'B', text: 'b' },
      { kind: 'reply', label: 'C', text: 'c' },
      { kind: 'reply', label: 'D', text: 'd' },
      { kind: 'reply', label: 'E', text: 'e' },
    ];
    const r = parseRelayActions(block(JSON.stringify(list)));
    expect(r.actions.map((a) => a.label)).toEqual(['A', 'B', 'C', 'D']);
  });

  it('keeps a reply’s acceptEdits mode and ignores any other', () => {
    const r = parseRelayActions(
      block(
        JSON.stringify([
          { kind: 'reply', label: 'Go', text: 'Go ahead.', mode: 'acceptEdits' },
          { kind: 'reply', label: 'Odd', text: 'Hm.', mode: 'yolo' },
          { kind: 'reply', label: 'Ask', text: 'Why?' },
        ]),
      ),
    );
    expect(r.actions).toEqual([
      { kind: 'reply', label: 'Go', text: 'Go ahead.', mode: 'acceptEdits' },
      { kind: 'reply', label: 'Odd', text: 'Hm.' },
      { kind: 'reply', label: 'Ask', text: 'Why?' },
    ]);
  });

  it('gives nothing for bad JSON, and hides a half-written block', () => {
    expect(parseRelayActions(block('{nope')).actions).toEqual([]);
    const open = parseRelayActions('Hi\n```relay-actions\n{"actions": [');
    expect(open).toEqual({ actions: [], rest: 'Hi' });
  });
});

describe('isRiskyCommand', () => {
  it('asks for pushes, deletes and chains', () => {
    for (const c of [
      'git push origin x',
      'git reset --hard',
      'rm -rf build',
      'ls && rm x',
      'echo $(id)',
      'git branch -D old',
    ]) {
      expect(isRiskyCommand(c), c).toBe(true);
    }
  });
  it('runs read-only commands on a click', () => {
    for (const c of ['git status', 'git log --oneline -5', 'dart analyze lib/', 'pnpm typecheck']) {
      expect(isRiskyCommand(c), c).toBe(false);
    }
  });
});

describe('builtinIntent', () => {
  it('spots actions Relay already has buttons for', () => {
    expect(builtinIntent({ kind: 'run', label: 'p', command: 'git push -u origin HEAD' })).toBe(
      'push',
    );
    expect(builtinIntent({ kind: 'page', label: 't', path: '/test-bench/r?branch=x' })).toBe(
      'test',
    );
    expect(builtinIntent({ kind: 'run', label: 's', command: 'git status' })).toBeNull();
  });
});

describe('relayActionsInstruction', () => {
  it('asks for an answer button when a reply waits for approval, with an example that parses', () => {
    const text = relayActionsInstruction();
    expect(text).toMatch(/approve, confirm or choose/);
    const example = /e\.g\. (\{"kind": "reply", "label": "Approve"[^\n]*?\})\. Do not/.exec(
      text,
    )?.[1];
    expect(example).toBeDefined();
    const r = parseRelayActions(block(`[${example}]`));
    expect(r.actions).toEqual([
      { kind: 'reply', label: 'Approve', text: 'Approved, go ahead.', mode: 'acceptEdits' },
    ]);
  });
});

describe('Test Bench finding actions', () => {
  it('reads a proposed finding, keeping only what it knows', () => {
    const r = parseRelayActions(
      block(
        JSON.stringify([
          {
            kind: 'finding-add',
            label: 'Log it',
            title: 'Badge overlaps the title',
            severity: 'minor',
            description: '  On small phones  ',
            steps: '',
            images: ['a.png', 'a.png'],
          },
          { kind: 'finding-add', label: 'No title', title: '' },
          { kind: 'finding-add', label: 'Odd severity', title: 'Something', severity: 'huge' },
        ]),
      ),
    );
    expect(r.actions).toEqual([
      {
        kind: 'finding-add',
        label: 'Log it',
        title: 'Badge overlaps the title',
        severity: 'minor',
        description: 'On small phones',
        images: ['a.png'],
      },
      { kind: 'finding-add', label: 'Odd severity', title: 'Something' },
    ]);
  });

  it('reads a close, and drops one with an unknown status', () => {
    const r = parseRelayActions(
      block(
        JSON.stringify([
          {
            kind: 'finding-close',
            label: 'Not a bug',
            id: 'f1',
            status: 'wontfix',
            reason: 'By design',
          },
          { kind: 'finding-close', label: 'Works', id: 'f2', status: 'verified' },
          { kind: 'finding-close', label: 'Guess', id: 'f3', status: 'fixed', reason: 'x' },
          { kind: 'finding-close', label: 'No id', status: 'wontfix' },
        ]),
      ),
    );
    expect(r.actions).toEqual([
      {
        kind: 'finding-close',
        label: 'Not a bug',
        id: 'f1',
        status: 'wontfix',
        reason: 'By design',
      },
      { kind: 'finding-close', label: 'Works', id: 'f2', status: 'verified', reason: '' },
    ]);
  });
});
