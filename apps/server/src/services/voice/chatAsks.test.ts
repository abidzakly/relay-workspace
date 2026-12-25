import { describe, expect, it } from 'vitest';
import { RelayAgentTools, type RelayApi } from '../relayAgentTools';
import { Proposals } from './proposals';
import { PendingNavigation } from './navigation';
import { OpenPage, mapAnswers, pendingAsks, sessionFromPage } from './chatAsks';
import type { AskEvent } from '../cockpit/staleAsks';

const plan = (id: string, exec?: { model: string; effort: string | null }): AskEvent => ({
  k: 'ask',
  id,
  ask: 'plan',
  tool: 'ExitPlanMode',
  summary: 'The plan is ready for your review',
  detail: null,
  plan: '# Fix it\nDo the thing.',
  questions: [],
  canRemember: false,
  ...(exec ? { exec } : {}),
});
const question: AskEvent = {
  k: 'ask',
  id: 'q-1',
  ask: 'question',
  tool: 'AskUserQuestion',
  summary: 'The agent has a question',
  detail: null,
  plan: null,
  questions: [
    {
      question: 'Q1 - Scope: which bugs?',
      multiSelect: false,
      options: [
        { label: 'Both (Recommended)', description: null, recommended: true },
        { label: 'Only one', description: null },
      ],
    },
    {
      question: 'Q2 - Areas: which ones?',
      multiSelect: true,
      options: [
        { label: 'Board', description: null },
        { label: 'Cockpit', description: null },
      ],
    },
  ],
  canRemember: false,
};
const permission: AskEvent = {
  k: 'ask',
  id: 'p-1',
  ask: 'permission',
  tool: 'Bash',
  summary: 'Run a command',
  detail: 'rm -rf build',
  plan: null,
  questions: [],
  canRemember: true,
};
const line = (e: object) => JSON.stringify(e);
const logOf = (...evs: object[]) => [...evs.map(line), ''].join('\n');

describe('pendingAsks', () => {
  it('keeps the cards without an ask_done', () => {
    const log = logOf(
      { k: 'user', text: 'hi' },
      plan('old'),
      { k: 'ask_done', id: 'old', outcome: 'revised' },
      plan('new'),
      permission,
    );
    expect(pendingAsks(log).map((a) => a.id)).toEqual(['new', 'p-1']);
  });
});

describe('sessionFromPage', () => {
  it('reads the session of a Cockpit page', () => {
    expect(sessionFromPage('/cockpit?ws=chat&session=abcd-1234-ef&tab=agent')).toBe('abcd-1234-ef');
    expect(sessionFromPage('/mrs?session=abcd-1234-ef')).toBeNull();
    expect(sessionFromPage('/cockpit?session=../x')).toBeNull();
    expect(sessionFromPage(null)).toBeNull();
  });
});

describe('mapAnswers', () => {
  it('maps numbers and loose labels onto the exact question and label', () => {
    expect(mapAnswers(question, { 1: 'both', Q2: 'board, cockpit' })).toEqual({
      answers: {
        'Q1 - Scope: which bugs?': 'Both (Recommended)',
        'Q2 - Areas: which ones?': 'Board, Cockpit',
      },
    });
  });
  it('keeps free text and only one label for a single choice', () => {
    expect(
      mapAnswers(question, { 'Q1 - Scope: which bugs?': 'none, later', 2: ['Board'] }),
    ).toEqual({
      answers: { 'Q1 - Scope: which bugs?': 'none', 'Q2 - Areas: which ones?': 'Board' },
    });
  });
  it('names what is still unanswered', () => {
    expect(mapAnswers(question, { 1: 'Only one' })).toEqual({
      missing: ['Q2 - Areas: which ones?'],
    });
  });
});

const SELF = 'jarvis-0000-0000';

function make(opts: {
  logs: Record<string, string>;
  sessions?: object[];
  page?: string;
  confirmAnswers?: boolean;
}) {
  const posts: { path: string; body: unknown }[] = [];
  const proposals = new Proposals();
  const navigation = new PendingNavigation();
  const openPage = new OpenPage();
  openPage.set(opts.page);
  const api: RelayApi = {
    get: async (p) => {
      if (p === '/api/cockpit/sessions') return { items: opts.sessions ?? [] };
      throw new Error(`no route ${p}`);
    },
    post: async (path, body) => {
      posts.push({ path, body });
      if (path.endsWith('/split')) return { id: 'next-0000-0001', workspaceId: 'chat' };
      return {};
    },
  };
  const tools = new RelayAgentTools({
    api,
    authorize: async () => undefined,
    readChatLog: async (id) => opts.logs[id] ?? '',
    proposals,
    navigation,
    openPage,
    selfChatId: () => SELF,
    confirmAnswers: () => opts.confirmAnswers === true,
  });
  const run = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await tools.call('t', name, args);
    const text = (r.content[0] as { text: string }).text;
    return { isError: r.isError, data: r.isError ? text : JSON.parse(text) };
  };
  const sent = () =>
    posts
      .filter((p) => p.path.endsWith('/input'))
      .map((p) => ({
        path: p.path,
        cmd: JSON.parse((p.body as { data: string }).data) as Record<string, unknown>,
      }));
  return { run, posts, proposals, navigation, sent };
}

const CHAT = 'chat-aaaa-0001';
const OTHER = 'chat-bbbb-0002';

describe('chat_read', () => {
  it('lists the waiting plan', async () => {
    const { run } = make({
      logs: { [CHAT]: logOf({ k: 'text', text: 'here it is' }, plan('pl-1')) },
    });
    const r = await run('chat_read', { id: CHAT });
    expect(r.data.pending).toEqual([
      expect.objectContaining({ askId: 'pl-1', kind: 'plan', plan: '# Fix it Do the thing.' }),
    ]);
  });
});

describe('chat_answer', () => {
  it('approves the plan of the open chat, keeping its model, after a yes', async () => {
    const { run, proposals, sent } = make({
      logs: { [CHAT]: logOf(plan('pl-1', { model: 'claude-sonnet-5-5', effort: 'medium' })) },
      page: `/cockpit?ws=x&session=${CHAT}&tab=agent`,
    });
    const r = await run('chat_answer', { action: 'approve' });
    expect(r.data.status).toBe('awaiting_confirmation');
    expect(sent()).toEqual([]);
    const p = proposals.take()!;
    expect(p.summary.en).toContain('keeping its model');
    await p.run('en');
    expect(sent()).toEqual([
      {
        path: `/api/cockpit/sessions/${CHAT}/input`,
        cmd: { type: 'answer', id: 'pl-1', allow: true, execModel: false },
      },
    ]);
  });

  it('runs on the suggested model only when asked', async () => {
    const { run, proposals, sent } = make({
      logs: { [CHAT]: logOf(plan('pl-1', { model: 'claude-sonnet-5-5', effort: null })) },
    });
    await run('chat_answer', { id: CHAT, action: 'approve', model: 'exec' });
    await proposals.take()!.run('en');
    expect(sent()[0]!.cmd).toMatchObject({ allow: true, execModel: true });
  });

  it('finds the only waiting chat when none is open, skipping Jarvis itself', async () => {
    const { run, proposals, sent } = make({
      logs: { [CHAT]: logOf(permission), [SELF]: logOf(plan('self')) },
      sessions: [
        { id: SELF, waiting: true, asking: true, title: 'Jarvis' },
        { id: CHAT, waiting: true, asking: true, title: 'Clean up' },
        { id: OTHER, waiting: true, asking: false, title: 'Idle' },
      ],
    });
    await run('chat_answer', { action: 'allow' });
    await proposals.take()!.run('en');
    expect(sent()).toEqual([
      {
        path: `/api/cockpit/sessions/${CHAT}/input`,
        cmd: { type: 'answer', id: 'p-1', allow: true },
      },
    ]);
  });

  it('asks which chat when several wait', async () => {
    const { run } = make({
      logs: { [CHAT]: logOf(plan('a')), [OTHER]: logOf(plan('b')) },
      sessions: [
        { id: CHAT, waiting: true, title: 'One' },
        { id: OTHER, waiting: true, title: 'Two' },
      ],
    });
    const r = await run('chat_answer', { action: 'approve' });
    expect(r.isError).toBe(true);
    expect(r.data).toContain('Several chats are waiting');
  });

  it('refuses an action the card does not take', async () => {
    const { run } = make({ logs: { [CHAT]: logOf(permission) } });
    expect((await run('chat_answer', { id: CHAT, action: 'approve' })).isError).toBe(true);
  });

  it('sends a revision with its message', async () => {
    const { run, proposals, sent } = make({ logs: { [CHAT]: logOf(plan('pl-1')) } });
    expect((await run('chat_answer', { id: CHAT, action: 'revise' })).isError).toBe(true);
    await run('chat_answer', { id: CHAT, action: 'revise', message: 'skip the tests' });
    await proposals.take()!.run('en');
    expect(sent()[0]!.cmd).toEqual({
      type: 'answer',
      id: 'pl-1',
      allow: false,
      message: 'skip the tests',
    });
  });

  it('splits the plan into a new session and opens it', async () => {
    const { run, proposals, posts, navigation } = make({ logs: { [CHAT]: logOf(plan('pl-1')) } });
    await run('chat_answer', { id: CHAT, action: 'split' });
    await proposals.take()!.run('en');
    expect(posts).toEqual([
      { path: `/api/cockpit/sessions/${CHAT}/split`, body: { reason: 'plan', askId: 'pl-1' } },
    ]);
    expect(navigation.take()).toBe('/cockpit?ws=chat&session=next-0000-0001&tab=agent');
  });

  it('sends question answers at once by default', async () => {
    const { run, proposals, sent } = make({ logs: { [CHAT]: logOf(question) } });
    const r = await run('chat_answer', {
      id: CHAT,
      action: 'answer',
      answers: { 1: 'Both', 2: 'Cockpit' },
    });
    expect(r.data.status).toBe('sent');
    expect(proposals.take()).toBeNull();
    expect(sent()[0]!.cmd).toEqual({
      type: 'answer',
      id: 'q-1',
      allow: true,
      answers: {
        'Q1 - Scope: which bugs?': 'Both (Recommended)',
        'Q2 - Areas: which ones?': 'Cockpit',
      },
    });
  });

  it('waits for a yes on answers when the setting is on', async () => {
    const { run, proposals, sent } = make({
      logs: { [CHAT]: logOf(question) },
      confirmAnswers: true,
    });
    const r = await run('chat_answer', {
      id: CHAT,
      action: 'answer',
      answers: { 1: 'Both', 2: 'Board' },
    });
    expect(r.data.status).toBe('awaiting_confirmation');
    expect(sent()).toEqual([]);
    await proposals.take()!.run('en');
    expect(sent()).toHaveLength(1);
  });

  it('reports the questions still unanswered', async () => {
    const { run, sent } = make({ logs: { [CHAT]: logOf(question) } });
    const r = await run('chat_answer', { id: CHAT, action: 'answer', answers: { 1: 'Both' } });
    expect(r.isError).toBe(true);
    expect(r.data).toContain('Q2 - Areas');
    expect(sent()).toEqual([]);
  });
});
