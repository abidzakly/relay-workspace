import { describe, expect, it } from 'vitest';
import { RelayAgentTools, type RelayApi } from '../relayAgentTools';
import { Proposals } from './proposals';
import { chatRows, inFolder, loose } from './chatList';

const SELF = 'jarvis-0000-0000';
const sessions = [
  {
    id: 'chat-aaaa-0001',
    workspaceId: 'chat',
    title: 'Distinct Card Colors Per Tag',
    state: 'running',
    waiting: true,
    asking: true,
    startedAt: 100,
    lastOutputAt: 500,
    chat: { dir: '/Users/x/Work/relay-company', projectId: 'p1' },
  },
  {
    id: 'chat-aaaa-0002',
    workspaceId: 'chat',
    title: 'Configurable key points',
    state: 'running',
    waiting: true,
    asking: false,
    startedAt: 50,
    lastOutputAt: 900,
    chat: { dir: '/Users/x/Work/relay-company', projectId: 'p1' },
  },
  {
    id: 'ws-session-0003',
    workspaceId: 'vesmon',
    title: 'Fleet report',
    state: 'running',
    waiting: false,
    startedAt: 10,
    lastOutputAt: 20,
  },
  {
    id: SELF,
    workspaceId: 'chat',
    title: 'Jarvis',
    state: 'running',
    waiting: false,
    startedAt: 1,
  },
];
const workspaces = [{ id: 'vesmon', name: 'Vesmon Mobile', absPath: '/Users/x/Work/vesmon' }];
const projects = [{ id: 'p1', name: 'relay-company', path: '/Users/x/Work/relay-company' }];

describe('chatList', () => {
  it('matches "Relay Company" to the relay-company folder, skipping Jarvis', () => {
    expect(loose('Relay Company')).toBe(loose('relay-company'));
    const rows = chatRows(sessions, workspaces, projects, SELF);
    expect(rows.map((r) => r.id)).not.toContain(SELF);
    expect(inFolder(rows, 'Relay Company').map((r) => r.id)).toEqual([
      'chat-aaaa-0001',
      'chat-aaaa-0002',
    ]);
    expect(inFolder(rows, 'vesmon').map((r) => r.id)).toEqual(['ws-session-0003']);
  });
});

function make(search: object[] = []) {
  const api: RelayApi = {
    get: async (p) => {
      if (p === '/api/cockpit/sessions') return { items: sessions };
      if (p === '/api/cockpit/workspaces') return { items: workspaces };
      if (p === '/api/cockpit/chats/config') return { projects };
      if (p.startsWith('/api/cockpit/chat-storage/search')) return { items: search };
      throw new Error(`no route ${p}`);
    },
    post: async () => ({}),
  };
  const tools = new RelayAgentTools({
    api,
    authorize: async () => undefined,
    readChatLog: async () => '',
    proposals: new Proposals(),
    selfChatId: () => SELF,
  });
  return async (name: string, args: Record<string, unknown> = {}) => {
    const r = await tools.call('t', name, args);
    const text = (r.content[0] as { text: string }).text;
    return { isError: r.isError, data: r.isError ? text : JSON.parse(text) };
  };
}

describe('chats_search', () => {
  it('finds chats by folder name as well as by what was said', async () => {
    const run = make([{ id: 'ws-session-0003', count: 2, snippet: 'relay company mention' }]);
    const r = await run('chats_search', { query: 'Relay Company' });
    expect(r.data.chats).toEqual([
      {
        id: 'chat-aaaa-0002',
        title: 'Configurable key points',
        folder: 'relay-company',
        matchedBy: 'folder',
        running: true,
      },
      {
        id: 'chat-aaaa-0001',
        title: 'Distinct Card Colors Per Tag',
        folder: 'relay-company',
        matchedBy: 'folder',
        running: true,
        waitingCard: true,
      },
      {
        id: 'ws-session-0003',
        title: 'Fleet report',
        folder: 'Vesmon Mobile',
        running: true,
        matches: 2,
        snippet: 'relay company mention',
      },
    ]);
  });
  it('finds a chat by its title', async () => {
    const r = await make()('chats_search', { query: 'card colors' });
    expect(r.data.chats.map((c: { id: string }) => c.id)).toEqual(['chat-aaaa-0001']);
  });
});

describe('chats_list', () => {
  it('lists a folder newest first and marks a waiting card', async () => {
    const r = await make()('chats_list', { workspace: 'relay company' });
    expect(r.data.total).toBe(2);
    expect(r.data.chats.map((c: { id: string }) => c.id)).toEqual([
      'chat-aaaa-0002',
      'chat-aaaa-0001',
    ]);
    expect(r.data.chats[1].waitingCard).toBe(true);
  });
  it('names the folders there are when none matches', async () => {
    const r = await make()('chats_list', { workspace: 'nope' });
    expect(r.isError).toBe(true);
    expect(r.data).toContain('relay-company');
    expect(r.data).toContain('Vesmon Mobile');
  });
});
