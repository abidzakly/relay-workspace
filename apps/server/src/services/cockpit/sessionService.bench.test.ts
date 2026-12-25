import type { ConversationEvent, Finding } from '@relay/shared';
import { describe, expect, it, vi } from 'vitest';
import { CockpitSessionService } from './sessionService';
import { SessionBenchLinks } from './sessionBenchLinks';
import { SessionSplits } from './sessionSplits';

const memory = () => {
  let v: unknown;
  return { load: () => v, save: (x: unknown) => void (v = x) };
};

const finding = (id: string, status: Finding['status'], title: string): Finding => ({
  id,
  cardId: 'c',
  repoId: 'app',
  branch: 'feat/x',
  title,
  severity: 'major',
  acKey: null,
  description: '',
  steps: '',
  expected: '',
  actual: '',
  screenshotPath: null,
  images: [],
  imagesCleaned: false,
  figma: [],
  source: 'human',
  status,
  runId: null,
  fixCommitSha: null,
  parentId: null,
  originSession: null,
  closeNote: '',
  createdAt: 1,
  updatedAt: 1,
});

/** Session `old` waits for plan approval; the bench of `feat/x` has the given findings. */
function make() {
  const events: ConversationEvent[] = [
    { k: 'user', text: 'Fix the findings' },
    {
      k: 'ask',
      id: 'p1',
      ask: 'plan',
      tool: 'ExitPlanMode',
      summary: 'The plan is ready for your review',
      detail: null,
      plan: '1. Fix them',
      questions: [],
      canRemember: false,
    },
  ];
  const log = events.map((e) => JSON.stringify(e)).join('\n') + '\n';
  const live: Record<string, unknown>[] = [
    { id: 'old', kind: 'claude', workspaceId: 'w', state: 'running', waiting: true, title: 'Fix' },
  ];
  const starts: Record<string, unknown>[] = [];
  const inputs: { id: string; data: string }[] = [];
  const host = {
    sessions: async () => live,
    sessionStart: async (_ref: unknown, o: Record<string, unknown>) => {
      starts.push(o);
      const s = { id: `new${starts.length}`, kind: o.kind, workspaceId: 'w', state: 'running' };
      live.push(s);
      return s;
    },
    sessionAttach: async (_id: string, _from: number, on: (e: unknown) => void) => {
      on({ t: 'data', data: log });
    },
    sessionPause: vi.fn(async () => undefined),
    sessionKill: vi.fn(async () => undefined),
    sessionInput: vi.fn(async (id: string, data: string) => void inputs.push({ id, data })),
    wsCheckpoint: async () => ({ n: 1 }),
  };
  let findings: Finding[] = [finding('f1', 'open', 'Save stays off')];
  const benchLinks = new SessionBenchLinks(memory() as never);
  const bound: { token: string; id: string }[] = [];
  const svc = new CockpitSessionService({
    host: host as never,
    workspaces: { ref: () => ({}) } as never,
    log: { warn: () => undefined, debug: () => undefined, info: () => undefined } as never,
    preferredAgent: () => 'claude',
    cursorBootMs: 0,
    pollMs: 3_600_000,
    splits: new SessionSplits(memory() as never),
    benchLinks,
    benchFindings: async () => findings,
    benchTools: {
      profileFor: () => ({ url: 'http://127.0.0.1:3000', token: 'b'.repeat(32), write: false }),
      bind: (token: string, id: string) => void bound.push({ token, id }),
      revoke: () => undefined,
    },
  });
  const sent = (id: string) =>
    inputs
      .filter((i) => i.id === id)
      .map((i) => i.data)
      .join('\n');
  return {
    svc,
    inputs,
    starts,
    bound,
    benchLinks,
    sent,
    setFindings: (f: Finding[]) => void (findings = f),
  };
}

describe('a session tied to a Test Bench', () => {
  it('is told how to propose changes and the findings once, then only when they change', async () => {
    const { svc, inputs, sent, setFindings } = make();
    svc.linkBench('old', { repoId: 'app', branch: 'feat/x' });

    await svc.prompt('old', 'first');
    expect(sent('old')).toContain('Test Bench (Relay)');
    expect(sent('old')).toContain('finding-close');
    expect(sent('old')).toContain('- f1 [major] open: Save stays off');
    expect(sent('old')).toContain('mcp__test_bench__list_findings');

    inputs.length = 0;
    await svc.prompt('old', 'second');
    expect(sent('old')).not.toContain('Test Bench');

    setFindings([finding('f1', 'wontfix', 'Save stays off')]);
    inputs.length = 0;
    await svc.prompt('old', 'third');
    expect(sent('old')).toContain('Test Bench findings changed');
    expect(sent('old')).toContain('- f1 [major] wontfix: Save stays off');
  });

  it('says nothing about the bench to a session that is not tied to one', async () => {
    const { svc, sent } = make();
    await svc.prompt('old', 'hello');
    expect(sent('old')).not.toContain('Test Bench');
  });

  it('keeps its bench when it continues in a new session, which is told about it', async () => {
    const { svc, benchLinks, sent } = make();
    svc.linkBench('old', { repoId: 'app', branch: 'feat/x' });
    await svc.split('old', { reason: 'plan' });
    expect(benchLinks.get('new1')).toEqual({ repoId: 'app', branch: 'feat/x' });
    expect(sent('new1')).toContain('Test Bench (Relay)');
  });

  it('starts every MCP session with the test_bench tools, and lists its bench', async () => {
    const { svc, starts, bound } = make();
    const s = await svc.start({ workspaceId: 'w', kind: 'claude', cols: 100, rows: 30 });
    expect(starts[0]?.bench).toMatchObject({ write: false });
    expect(bound).toEqual([{ token: 'b'.repeat(32), id: s.id }]);
    svc.linkBench(s.id, { repoId: 'app', branch: 'feat/x' });
    const view = (await svc.list()).find((x) => x.id === s.id);
    expect(view?.bench).toEqual({ repoId: 'app', branch: 'feat/x' });
  });
});
