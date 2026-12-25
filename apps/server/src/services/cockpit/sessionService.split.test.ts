import type { ConversationEvent } from '@relay/shared';
import { describe, expect, it, vi } from 'vitest';
import { FigmaRefs } from '../figma/figmaRefs';
import { CockpitSessionService } from './sessionService';
import { SessionFigmaLinks } from './sessionFigma';
import { SessionNotionDocs } from './sessionNotion';
import { SessionSplits } from './sessionSplits';

const FIGMA_URL = 'https://www.figma.com/design/AbCdEf1234567/Mobile?node-id=13333-111825';

const memory = () => {
  let v: unknown;
  return { load: () => v, save: (x: unknown) => void (v = x) };
};

/** Session `old` planned with `@figma:mobile` and `@notion:contract` and waits for plan approval. */
function make(opts: { figmaWrite?: boolean; bridgeDown?: boolean } = {}) {
  const events: ConversationEvent[] = [
    { k: 'user', text: 'Build the list from @figma:mobile and @notion:contract' },
    {
      k: 'ask',
      id: 'p1',
      ask: 'plan',
      tool: 'ExitPlanMode',
      summary: 'The plan is ready for your review',
      detail: null,
      plan: '1. Build the list',
      questions: [],
      canRemember: false,
    },
  ];
  const log = events.map((e) => JSON.stringify(e)).join('\n') + '\n';
  const live: Record<string, unknown>[] = [
    { id: 'old', kind: 'claude', workspaceId: 'w', state: 'running', waiting: true, title: 'List' },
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
    wsSaveAttachment: async (_ref: unknown, group: string, name: string) => ({
      path: `.relay/${group}/${name}`,
    }),
  };
  const figmaLinks = new SessionFigmaLinks(memory());
  figmaLinks.add('old', [{ url: FIGMA_URL, label: 'mobile', auto: false }]);
  const notionDocs = new SessionNotionDocs(memory());
  notionDocs.add('old', [
    {
      label: 'contract',
      pageId: 'p-1',
      title: 'API contract',
      url: 'https://notion.so/p-1',
      auto: false,
      path: 'notion/contract.md',
    },
  ]);
  const figma = {
    requireOpen: async () => {
      if (opts.bridgeDown) throw new Error('Figma bridge is not running');
    },
    nodeSpec: async () => ({ id: '13333:111825' }),
    image: async () => null,
    nodeName: async () => null,
  };
  const grants = new Map<string, { write: boolean; fileKeys: string[] }>([
    ['old', { write: !!opts.figmaWrite, fileKeys: opts.figmaWrite ? ['AbCdEf1234567'] : [] }],
  ]);
  const setAccess = vi.fn((id: string, p: { write: boolean; fileKeys: string[] }) => {
    grants.set(id, p);
    return { available: true, ...p };
  });
  const splits = new SessionSplits(memory() as never);
  const svc = new CockpitSessionService({
    host: host as never,
    workspaces: { ref: () => ({}) } as never,
    log: { warn: () => undefined, debug: () => undefined, info: () => undefined } as never,
    preferredAgent: () => 'claude',
    cursorBootMs: 0,
    pollMs: 3_600_000,
    splits,
    figmaLinks,
    notionDocs,
    figmaRefs: new FigmaRefs({
      figma: figma as never,
      links: figmaLinks,
      saveAttachment: (_ref, group, name) => host.wsSaveAttachment(null, group, name),
      ref: () => ({}) as never,
    }),
    figma: {
      profileFor: (w: { write: boolean }) => ({ url: 'u', token: 't', write: w.write }),
      bind: (_t: string, id: string) =>
        void (grants.has(id) || grants.set(id, { write: false, fileKeys: [] })),
      revoke: () => undefined,
      access: (id: string) => {
        const g = grants.get(id);
        return g ? { available: true, ...g } : { available: false, write: false, fileKeys: [] };
      },
      setAccess,
    } as never,
  });
  return { svc, host, starts, inputs, figmaLinks, notionDocs, setAccess, splits, live };
}

describe('split: the new session keeps the old one’s context', () => {
  it('carries Figma labels and Notion docs, so a brief mentioning them goes through', async () => {
    const { svc, inputs, figmaLinks, notionDocs } = make();
    const next = await svc.split('old', { reason: 'plan' });
    expect(next.id).toBe('new1');
    expect(figmaLinks.get('new1').map((l) => l.label)).toEqual(['mobile']);
    expect(notionDocs.get('new1').map((d) => d.label)).toEqual(['contract']);
    const brief = inputs
      .filter((i) => i.id === 'new1')
      .map((i) => i.data)
      .join('\n');
    expect(brief).toContain('@figma:mobile');
    expect(brief).toContain('figma-13333-111825.json');
  });

  it('keeps Figma write access (limited to the same files)', async () => {
    const { svc, starts, setAccess } = make({ figmaWrite: true });
    await svc.split('old', { reason: 'plan' });
    expect(starts[0]).toMatchObject({ figma: { write: true } });
    expect(setAccess).toHaveBeenCalledWith('new1', { write: true, fileKeys: ['AbCdEf1234567'] });
  });

  it('starts read-only when the old session was read-only', async () => {
    const { svc, starts, setAccess } = make();
    await svc.split('old', { reason: 'plan' });
    expect(starts[0]?.figma).not.toEqual({ write: true });
    expect(setAccess).not.toHaveBeenCalled();
  });
});

describe('split: a failure never strands the work', () => {
  it('rolls back: the new session ends, the old one keeps its plan and takes messages', async () => {
    const { svc, host, splits } = make({ bridgeDown: true });
    await expect(svc.split('old', { reason: 'plan' })).rejects.toThrow(/bridge/);
    expect(host.sessionKill).toHaveBeenCalledWith('new1');
    expect(host.sessionPause).not.toHaveBeenCalled();
    expect(splits.get('old')).toBeUndefined();
    await expect(svc.prompt('old', 'approve the plan')).resolves.toBeDefined();
  });

  it('stops the old agent and links the two only once the brief went out', async () => {
    const { svc, host, splits } = make();
    await svc.split('old', { reason: 'plan' });
    expect(host.sessionPause).toHaveBeenCalledWith('old');
    expect(host.sessionKill).not.toHaveBeenCalled();
    expect(splits.get('old')?.to?.id).toBe('new1');
  });
});

describe('goBack', () => {
  it.each(['old', 'new1'])(
    'from %s: the old session takes messages again, the new one is kept to read',
    async (side) => {
      const { svc, host } = make();
      await svc.split('old', { reason: 'plan' });
      host.sessionPause.mockClear();
      await svc.goBack(side);
      expect(host.sessionPause).toHaveBeenCalledWith('new1');
      const list = await svc.list();
      const old = list.find((s) => s.id === 'old');
      const next = list.find((s) => s.id === 'new1');
      expect(old?.continuedIn).toBeUndefined();
      expect(old?.cameBackFrom?.id).toBe('new1');
      expect(next).toMatchObject({ wentBack: true, continuedIn: { id: 'old' } });
      await expect(svc.prompt('old', 'approve the plan')).resolves.toBeDefined();
      await expect(svc.prompt('new1', 'hi')).rejects.toThrow(/continues in another/);
      await expect(svc.goBack('new1')).rejects.toThrow(/no earlier session/);
    },
  );

  it('refuses a session that was never continued', async () => {
    const { svc } = make();
    await expect(svc.goBack('old')).rejects.toThrow(/no earlier session/);
  });

  it('lets the old session move on again after coming back', async () => {
    const { svc, splits } = make();
    await svc.split('old', { reason: 'plan' });
    await svc.goBack('old');
    await svc.split('old', { reason: 'plan' });
    expect(splits.get('old')?.to?.id).toBe('new2');
    expect(splits.get('old')?.returned).toBeUndefined();
  });
});
