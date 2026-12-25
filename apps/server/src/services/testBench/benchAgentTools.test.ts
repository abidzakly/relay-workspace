import type { TestBenchState } from '@relay/shared';
import { describe, expect, it } from 'vitest';
import { BenchAgentTools } from './benchAgentTools';

const state = {
  body: { ac: [{ key: 'k1', text: 'Save is enabled after an edit' }] },
  findings: [
    {
      id: 'f1',
      title: 'Save stays off',
      severity: 'major',
      status: 'open',
      source: 'human',
      acKey: 'k1',
      parentId: null,
      description: 'Only on Android',
      steps: '1. Edit',
      expected: '',
      actual: 'Disabled',
      images: [
        {
          id: '0123456789abcdef',
          name: 'a.png',
          mime: 'image/png',
          marks: [{ id: 'merah-1', color: 'red', tool: 'box', points: [[0, 0]] }],
        },
      ],
      figma: [],
      fixCommitSha: null,
      createdAt: 1,
    },
  ],
} as unknown as TestBenchState;

function make(linked: boolean) {
  const tools = new BenchAgentTools({
    link: (id) => (linked && id === 's1' ? { repoId: 'app', branch: 'feat/x' } : undefined),
    state: async () => state,
    relayUrl: 'http://127.0.0.1:3000',
    liveSessions: async () => ['s1'],
  });
  const { token } = tools.profileFor();
  tools.bind(token, 's1');
  return { tools, token };
}

const textOf = (r: { content: unknown[] }) => (r.content[0] as { text: string }).text;

describe('BenchAgentTools', () => {
  it('answers only for a session tied to a bench', async () => {
    const { tools, token } = make(false);
    const r = await tools.call(token, 'list_findings', {});
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/not tied to a Test Bench/);
  });

  it('lists the findings and gives one in full', async () => {
    const { tools, token } = make(true);
    expect(textOf(await tools.call(token, 'list_findings', {}))).toContain(
      '- f1 [major] open: Save stays off',
    );
    const one = textOf(await tools.call(token, 'get_finding', { id: 'f1' }));
    expect(one).toContain('Acceptance criterion: Save is enabled after an edit');
    expect(one).toContain('Description:\n  Only on Android');
    expect(one).toContain('a.png (marks: @merah-1)');
    const none = await tools.call(token, 'get_finding', { id: 'nope' });
    expect(none.isError).toBe(true);
  });

  it('refuses a token it never gave', async () => {
    const { tools } = make(true);
    await expect(tools.call('x'.repeat(40), 'list_findings', {})).rejects.toBeTruthy();
  });
});
