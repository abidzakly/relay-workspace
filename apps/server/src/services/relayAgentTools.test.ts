import { describe, expect, it } from 'vitest';
import { withGrill } from '@relay/shared';
import { RelayAgentTools, type RelayApi } from './relayAgentTools';
import { Proposals } from './voice/proposals';
import { PendingNavigation } from './voice/navigation';
import { PendingUiEffect } from './voice/uiEffects';
import { JarvisNotes } from './voice/jarvisNotes';

const NOW = Date.parse('2026-12-24T10:00:00Z');
const DAY = 86_400_000;

function make(
  routes: Record<string, unknown>,
  opts: { log?: string; denied?: boolean; api?: { method: string; url: string }[] } = {},
) {
  const posts: { path: string; body: unknown; method?: string | undefined }[] = [];
  const requests: { method: string; path: string; body: unknown }[] = [];
  const proposals = new Proposals();
  const navigation = new PendingNavigation();
  const effects = new PendingUiEffect();
  const rows: Record<string, unknown> = {};
  const notes = new JarvisNotes({
    getState: <T>(k: string) => rows[k] as T | undefined,
    setState: (k: string, v: unknown) => void (rows[k] = v),
  });
  const state = { ...routes };
  const api: RelayApi = {
    get: async (p) => {
      const hit = state[p];
      if (hit === undefined) throw new Error(`no route ${p}`);
      return typeof hit === 'function' ? (hit as () => unknown)() : hit;
    },
    post: async (path, body, method) => {
      posts.push({ path, body, method });
      const hit = state[`POST ${path}`];
      return typeof hit === 'function' ? (hit as () => unknown)() : (hit ?? {});
    },
    request: async (method, path, body) => {
      requests.push({ method, path, body });
      return state[`${method} ${path}`] ?? {};
    },
  };
  const tools = new RelayAgentTools({
    api,
    authorize: async () => {
      if (opts.denied) throw new Error('denied');
    },
    readChatLog: async () => opts.log ?? '',
    proposals,
    navigation,
    effects,
    notes,
    routes: () => opts.api ?? [],
    now: () => NOW,
    sleep: async () => undefined,
    bootWaitMs: 0,
  });
  const run = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await tools.call('t', name, args);
    const text = (r.content[0] as { text: string }).text;
    return { isError: r.isError, data: r.isError ? text : JSON.parse(text) };
  };
  return { tools, run, posts, requests, state, proposals, navigation, effects, notes };
}

describe('notes', () => {
  it('note_save saves at once, without a proposal, and leaves a notice for the tab', async () => {
    const { run, notes, proposals, effects } = make({});
    const r = await run('note_save', { text: 'Start new chats in Grill me mode.', source: 'said' });
    expect(r.data).toMatchObject({ saved: 'Start new chats in Grill me mode.', updated: false });
    expect(proposals.take()).toBeNull();
    expect(notes.list()).toHaveLength(1);
    expect(effects.takeNoteSaved()).toBe('Start new chats in Grill me mode.');
  });
  it('notes_list gives ids, note_save with replaces updates, note_forget deletes', async () => {
    const { run, notes } = make({});
    await run('note_save', { text: 'Call me Abid' });
    const listed = (await run('notes_list')).data as { notes: { id: string }[] };
    const id = listed.notes[0]!.id;
    const r = await run('note_save', {
      text: 'Call me Mas Abid',
      replaces: id,
      source: 'correction',
    });
    expect(r.data).toMatchObject({ updated: true });
    expect(notes.list().map((n) => n.text)).toEqual(['Call me Mas Abid']);
    expect((await run('note_forget', { text: 'mas abid' })).data).toEqual({
      forgot: 'Call me Mas Abid',
    });
    expect((await run('note_forget', { text: 'mas abid' })).isError).toBe(true);
    expect((await run('note_forget', {})).isError).toBe(true);
  });
});

describe('ui_language', () => {
  it('parks the language for the tab and refuses anything else', async () => {
    const { run, effects } = make({});
    expect((await run('ui_language', { lang: 'id' })).isError).toBeFalsy();
    expect(effects.takeLang()).toBe('id');
    expect(effects.takeLang()).toBeNull();
    expect((await run('ui_language', { lang: 'fr' })).isError).toBe(true);
  });
});

describe('ui_appearance', () => {
  it('parks the settings for the tab, adding up calls, and refuses values not allowed', async () => {
    const { run, effects } = make({});
    expect((await run('ui_appearance', { theme: 'light' })).isError).toBeFalsy();
    expect((await run('ui_appearance', { lightweight: true, fpsCap: 30 })).isError).toBeFalsy();
    expect(effects.takeAppearance()).toEqual({ theme: 'light', lightweight: true, fpsCap: 30 });
    expect(effects.takeAppearance()).toBeNull();
    expect((await run('ui_appearance', { theme: 'pink' })).isError).toBe(true);
    expect((await run('ui_appearance', { fpsCap: 45 })).isError).toBe(true);
    expect((await run('ui_appearance', {})).isError).toBe(true);
    expect(effects.takeAppearance()).toBeNull();
  });
});

describe('open_page', () => {
  it('leaves a Relay page for the tab', async () => {
    const { run, navigation } = make({});
    expect((await run('open_page', { path: '/mrs/vesmon/123' })).isError).toBeFalsy();
    expect(navigation.take()).toBe('/mrs/vesmon/123');
  });
  it('refuses anything that is not a Relay page', async () => {
    const { run, navigation } = make({});
    for (const path of ['https://evil.example', '/api/settings', '//x.y', '/mrs/../api']) {
      expect((await run('open_page', { path })).isError).toBe(true);
    }
    expect(navigation.take()).toBeNull();
  });
});

describe('RelayAgentTools reads', () => {
  const inbox = {
    reviewers: ['budi'],
    repos: [{ id: 'app' }],
    items: [
      {
        repoId: 'app',
        iid: 7,
        title: 'Notifications',
        author: 'me',
        mine: true,
        state: 'opened',
        reviewers: [{ username: 'budi.s', approved: false, commented: true }],
        approvedBy: [],
        unreadNotes: 2,
        unresolvedCount: 1,
        lastNoteAt: NOW - DAY,
        headPipeline: { status: 'success' },
        action: { label: 'Reply to review' },
      },
      { repoId: 'app', iid: 8, title: 'Other', author: 'someone', mine: false, reviewers: [] },
    ],
  };

  it('mrs_list keeps my MRs and matches a reviewer by part of the username', async () => {
    const { run } = make({ '/api/mrs?state=open': inbox });
    const hit = await run('mrs_list', { person: 'Budi' });
    expect(hit.data.total).toBe(1);
    expect(hit.data.items[0]).toMatchObject({ iid: 7, pipeline: 'success', unresolvedThreads: 1 });
    expect((await run('mrs_list', { person: 'nobody' })).data.total).toBe(0);
  });

  it('mr_threads hides resolved threads and filters by person', async () => {
    const { run } = make({
      '/api/mrs/app/7': {
        mr: { title: 'Notifications', state: 'opened' },
        approvals: { approvedBy: [] },
        discussions: {
          threads: [
            {
              resolvable: true,
              resolved: true,
              notes: [{ author: 'budi.s', body: 'old', createdAt: NOW }],
            },
            {
              resolvable: true,
              resolved: false,
              code: { path: 'a.dart', newLine: 3 },
              notes: [{ author: 'budi.s', body: 'rename this', createdAt: NOW }],
            },
            {
              resolvable: true,
              resolved: false,
              notes: [{ author: 'dian', body: 'hm', createdAt: NOW }],
            },
          ],
        },
      },
    });
    const all = await run('mr_threads', { repo: 'app', iid: 7 });
    expect(all.data.threadsTotal).toBe(2);
    const budi = await run('mr_threads', { repo: 'app', iid: 7, person: 'budi' });
    expect(budi.data.threads).toHaveLength(1);
    expect(budi.data.threads[0]).toMatchObject({ file: 'a.dart', line: 3 });
  });

  it('mr_threads keeps plain comments and does not cut long bodies at 280', async () => {
    const long = 'x'.repeat(900);
    const { run } = make({
      '/api/mrs/app/7': {
        mr: { title: 'Notifications', state: 'opened' },
        approvals: { approvedBy: [] },
        discussions: {
          threads: [
            {
              resolvable: false,
              resolved: false,
              notes: [{ author: 'zein', body: long, createdAt: NOW }],
            },
          ],
        },
      },
    });
    const r = await run('mr_threads', { repo: 'app', iid: 7 });
    expect(r.data.threadsTotal).toBe(1);
    expect(r.data.threads[0].kind).toBe('comment');
    expect(r.data.threads[0].notes[0].text.length).toBeGreaterThan(280);
  });

  it('branches_recent finds a branch by card title within the window, newest first', async () => {
    const { run } = make({
      '/api/mrs?state=open': inbox,
      '/api/branches?repo=app': {
        rows: [
          { name: 'main', committedAt: NOW, isBase: true },
          {
            name: 'feat/push',
            committedAt: NOW - 3 * DAY,
            mine: true,
            subject: 'wip',
            card: { title: 'Notification settings', status: 'Doing' },
          },
          {
            name: 'feat/old',
            committedAt: NOW - 30 * DAY,
            mine: true,
            card: { title: 'Notification old' },
          },
          { name: 'feat/other', committedAt: NOW - DAY, mine: true, subject: 'login' },
        ],
      },
    });
    const r = await run('branches_recent', { query: 'notification' });
    expect(r.data.branches.map((b: { branch: string }) => b.branch)).toEqual(['feat/push']);
    expect(r.data.branches[0].daysAgo).toBe(3);
  });

  it('chat_read returns the last user and agent messages', async () => {
    const log = [
      '{"k":"user","text":"hi"}',
      '{"k":"text","text":"hello"}',
      '{"k":"turn"}',
      'junk',
    ].join('\n');
    const { run } = make({}, { log });
    const r = await run('chat_read', { id: 'session-1-aaaa' });
    expect(r.data.last).toEqual([
      { who: 'user', text: 'hi' },
      { who: 'agent', text: 'hello' },
    ]);
    expect((await run('chat_read', { id: '../x' })).isError).toBe(true);
  });

  it('refuses an unknown tool and a session without Relay tools', async () => {
    await expect(make({}).tools.call('t', 'rm_rf', {})).rejects.toThrow();
    await expect(make({}, { denied: true }).tools.list('t')).rejects.toThrow('denied');
  });
});

describe('RelayAgentTools actions', () => {
  const ws = { '/api/cockpit/workspaces': { items: [{ id: 'ws1', kind: 'repo' }] } };
  const dev = (items: unknown[]) => ({ '/api/cockpit/ws/ws1/devices': { items } });
  const emu = {
    id: 'Pixel_7',
    name: 'Pixel 7',
    platform: 'android',
    emulator: true,
    source: 'emulator',
  };

  it('emulator_boot reports an emulator that already runs and launches nothing', async () => {
    const { run, posts } = make({
      ...ws,
      ...dev([{ ...emu, id: 'emulator-5554', source: 'device' }]),
    });
    expect((await run('emulator_boot')).data.status).toBe('already_running');
    expect(posts).toEqual([]);
  });

  it('emulator_boot launches the bootable emulator and reports booting when it is slow', async () => {
    const { run, posts } = make({ ...ws, ...dev([emu]) });
    const r = await run('emulator_boot');
    expect(r.data.status).toBe('booting');
    expect(posts[0]!.path).toBe('/api/cockpit/ws/ws1/emulators/Pixel_7/launch');
  });

  it('branch_run puts the branch on this Mac and starts a flutter session on the running device', async () => {
    const running = {
      id: 'emulator-5554',
      name: 'Pixel 7',
      platform: 'android',
      emulator: true,
      source: 'device',
    };
    const { run, posts } = make({
      ...ws,
      ...dev([running]),
      'POST /api/test-bench/branch': { workspaceId: 'ws1' },
      'POST /api/cockpit/sessions': { id: 'run-1' },
    });
    const r = await run('branch_run', { repo: 'app', branch: 'feat/push' });
    expect(r.data).toMatchObject({
      status: 'started',
      sessionId: 'run-1',
      device: { id: 'emulator-5554' },
    });
    expect(posts.map((p) => p.path)).toEqual(['/api/test-bench/branch', '/api/cockpit/sessions']);
    expect(posts[1]!.body).toMatchObject({
      workspaceId: 'ws1',
      kind: 'flutter',
      deviceId: 'emulator-5554',
    });
  });

  it('branch_run says so when no device came up, and starts no session', async () => {
    const { run, posts } = make({
      ...ws,
      ...dev([]),
      'POST /api/test-bench/branch': { workspaceId: 'ws1' },
    });
    const r = await run('branch_run', { repo: 'app', branch: 'feat/push' });
    expect(r.isError).toBe(true);
    expect(posts.map((p) => p.path)).toEqual(['/api/test-bench/branch']);
  });
});

describe('RelayAgentTools changes', () => {
  const mr = { '/api/mrs/app/7': { mr: { title: 'Notifications' } } };

  it('mr_note only proposes: nothing is posted until the proposal is run', async () => {
    const { run, posts, proposals } = make({
      ...mr,
      'POST /api/mrs/app/7/note': { dryRun: false },
    });
    const r = await run('mr_note', { repo: 'app', iid: 7, body: 'Looks good to me' });
    expect(r.data.status).toBe('awaiting_confirmation');
    expect(posts).toEqual([]);
    const p = proposals.take()!;
    expect(p.summary.en).toContain('MR 7, Notifications');
    expect(p.summary.id).toContain('komentar');
    expect(await p.run('en')).toBe('Done, the comment is posted.');
    expect(posts[0]).toMatchObject({
      path: '/api/mrs/app/7/note',
      body: { body: 'Looks good to me' },
    });
  });

  it('says so when Relay is in dry-run mode', async () => {
    const { run, proposals } = make({ ...mr, 'POST /api/mrs/app/7/approve': { dryRun: true } });
    await run('mr_approve', { repo: 'app', iid: 7 });
    expect(await proposals.take()!.run('id')).toContain('dry-run');
  });

  it('mr_reply needs a thread, and mr_approve can take an approval back', async () => {
    const { run, posts, proposals } = make({
      ...mr,
      'POST /api/mrs/app/7/approve': { dryRun: false },
    });
    expect((await run('mr_reply', { repo: 'app', iid: 7, body: 'ok' })).isError).toBe(true);
    await run('mr_approve', { repo: 'app', iid: 7, approved: false });
    await proposals.take()!.run('en');
    expect(posts[0]!.body).toEqual({ approved: false });
  });

  it('card_set_status previews, then writes with a fresh token after the yes', async () => {
    const { run, posts, proposals } = make({
      'POST /api/cards/c1/status/preview': {
        cardTitle: 'Login',
        before: 'Doing',
        after: 'Ready',
        confirmToken: 't',
      },
      'POST /api/cards/c1/status': { dryRun: false },
    });
    const r = await run('card_set_status', { id: 'c1', status: 'Ready' });
    expect(r.data.summary).toBe('move the card "Login" from Doing to Ready');
    expect(posts.map((p) => p.path)).toEqual(['/api/cards/c1/status/preview']);
    await proposals.take()!.run('en');
    expect(posts.at(-1)).toMatchObject({
      path: '/api/cards/c1/status',
      method: 'PATCH',
      body: { status: 'Ready', confirmToken: 't' },
    });
  });

  it('card_set_status asks for a reason when the status needs one, then sends it', async () => {
    const { run, posts, proposals } = make({
      'POST /api/cards/c1/status/preview': {
        cardTitle: 'Login',
        before: 'Doing',
        after: 'Hold',
        confirmToken: 't',
        reasonRequired: true,
      },
      'POST /api/cards/c1/status': { dryRun: false },
    });
    expect((await run('card_set_status', { id: 'c1', status: 'Hold' })).isError).toBe(true);
    expect(proposals.take()).toBeNull();
    const r = await run('card_set_status', { id: 'c1', status: 'Hold', reason: 'API is down' });
    expect(r.data.summary).toBe('move the card "Login" from Doing to Hold, reason: API is down');
    await proposals.take()!.run('en');
    expect(posts.at(-1)).toMatchObject({
      body: { status: 'Hold', confirmToken: 't', reason: 'API is down' },
    });
  });

  it('refuses an empty comment before proposing anything', async () => {
    const { run, proposals } = make(mr);
    expect((await run('mr_note', { repo: 'app', iid: 7, body: '  ' })).isError).toBe(true);
    expect(proposals.take()).toBeNull();
  });
});

describe('RelayAgentTools: Cockpit, builds, pipelines, MR lifecycle', () => {
  const mr = { '/api/mrs/app/7': { mr: { title: 'Notifications' } } };

  it('chat_start proposes, then starts the chat and sends the first message', async () => {
    const { run, posts, proposals } = make({ 'POST /api/cockpit/chats': { id: 'chat-1234-ab' } });
    await run('chat_start', { prompt: 'Fix the login bug', mode: 'acceptEdits' });
    expect(posts).toEqual([]);
    const p = proposals.take()!;
    expect(p.double).toBeUndefined();
    await p.run('en');
    expect(posts).toEqual([
      { path: '/api/cockpit/chats', body: { mode: 'acceptEdits' }, method: undefined },
      {
        path: '/api/cockpit/sessions/chat-1234-ab/prompt',
        body: { data: 'Fix the login bug' },
        method: undefined,
      },
    ]);
  });

  it('chat_start in Grill me starts a Plan first chat whose first message grills the user', async () => {
    const { run, posts, proposals } = make({ 'POST /api/cockpit/chats': { id: 'chat-1234-ab' } });
    await run('chat_start', { prompt: 'Add dark mode', mode: 'grill' });
    const p = proposals.take()!;
    expect(p.summary.en).toContain('Grill me');
    await p.run('en');
    expect(posts[0]).toMatchObject({ body: { mode: 'plan' } });
    expect((posts[1]!.body as { data: string }).data).toBe(withGrill('Add dark mode'));
  });

  it('session_stop and mr_close always ask twice', async () => {
    const { run, proposals } = make({ ...mr, '/api/cockpit/sessions': { items: [] } });
    await run('session_stop', { id: 'chat-1234-ab' });
    expect(proposals.take()!.double).toBe(true);
    await run('mr_close', { repo: 'app', iid: 7 });
    const p = proposals.take()!;
    expect(p.double).toBe(true);
    expect(p.summary.en).toBe('close MR 7, Notifications without merging');
  });

  it('session_interrupt asks once and ends the turn with the STOP button input', async () => {
    const { run, posts, proposals } = make({
      '/api/cockpit/sessions': {
        items: [{ id: 'chat-1234-ab', title: 'Review', state: 'running' }],
      },
    });
    await run('session_interrupt', { id: 'chat-1234-ab' });
    const p = proposals.take()!;
    expect(p.double).toBeUndefined();
    expect(p.stops).toBe(true);
    expect(p.summary.en).toBe('stop what "Review" is doing now');
    expect(await p.run('en')).toBe('Done, it stopped.');
    expect(posts).toEqual([
      {
        path: '/api/cockpit/sessions/chat-1234-ab/input',
        body: { data: JSON.stringify({ type: 'interrupt' }) },
        method: undefined,
      },
    ]);
  });

  it('session_interrupt without an id picks the only running chat, and asks when there are several', async () => {
    const one = make({
      '/api/cockpit/sessions': {
        items: [
          { id: 'chat-1111-aa', title: 'Idle', state: 'idle' },
          { id: 'chat-2222-bb', title: 'Busy', state: 'running' },
        ],
      },
    });
    await one.run('session_interrupt');
    await one.proposals.take()!.run('en');
    expect(one.posts[0]!.path).toBe('/api/cockpit/sessions/chat-2222-bb/input');
    const two = make({
      '/api/cockpit/sessions': {
        items: [
          { id: 'chat-1111-aa', title: 'A', state: 'running' },
          { id: 'chat-2222-bb', title: 'B', state: 'running' },
        ],
      },
    });
    const r = await two.run('session_interrupt');
    expect(r.isError).toBe(true);
    expect(r.data).toContain('Several chats are running');
  });

  it('chat_read says whether the chat is running, from the session or else its log', async () => {
    const live = make(
      { '/api/cockpit/sessions': { items: [{ id: 'chat-1234-ab', state: 'running' }] } },
      { log: '{"k":"user","text":"go"}\n{"k":"turn","outcome":"done"}' },
    );
    expect((await live.run('chat_read', { id: 'chat-1234-ab' })).data).toMatchObject({
      running: true,
      runningNote: expect.stringContaining('session_interrupt'),
    });
    const gone = make(
      { '/api/cockpit/sessions': { items: [] } },
      { log: '{"k":"user","text":"go"}\n{"k":"text","text":"working"}' },
    );
    expect((await gone.run('chat_read', { id: 'chat-1234-ab' })).data).toMatchObject({
      running: true,
    });
    const done = make(
      { '/api/cockpit/sessions': { items: [{ id: 'chat-1234-ab', state: 'idle' }] } },
      { log: '{"k":"user","text":"go"}' },
    );
    expect((await done.run('chat_read', { id: 'chat-1234-ab' })).data).toMatchObject({
      running: false,
    });
  });

  it('build_start, pipeline_run and mr_create post the route bodies after the yes', async () => {
    const { run, posts, proposals } = make({ 'POST /api/mr-create': { dryRun: false, iid: 42 } });
    await run('build_start', { repo: 'app', mode: 'prod' });
    await proposals.take()!.run('en');
    await run('pipeline_run', { repo: 'app', ref: 'main' });
    await proposals.take()!.run('en');
    await run('mr_create', { repo: 'app', branch: 'feat/x', skipTestReason: 'no device today' });
    expect(await proposals.take()!.run('en')).toBe('Done, the merge request 42 is open.');
    expect(posts.map((p) => [p.path, p.body])).toEqual([
      ['/api/builds', { repo: 'app', mode: 'prod' }],
      ['/api/pipelines/app/run', { ref: 'main' }],
      ['/api/mr-create', { repoId: 'app', branch: 'feat/x', skipTestReason: 'no device today' }],
    ]);
  });

  it('pipelines_list reads ids for pipeline_retry', async () => {
    const { run } = make({
      '/api/pipelines/app?ref=main': {
        items: [
          { id: 9, ref: 'main', status: 'failed', user: 'me', createdAt: '2026-12-24T10:00:00Z' },
        ],
      },
    });
    expect((await run('pipelines_list', { repo: 'app', ref: 'main' })).data.pipelines).toEqual([
      { id: 9, ref: 'main', status: 'failed', by: 'me', at: '2026-12-24T10:00' },
    ]);
  });
});

describe('RelayAgentTools: api_routes and relay_api', () => {
  it('lists matching routes, never the secret ones', async () => {
    const { run } = make(
      {},
      {
        api: [
          { method: 'GET', url: '/api/sprints' },
          { method: 'POST', url: '/api/sprints/:id/close' },
          { method: 'GET', url: '/api/oauth/status' },
          { method: 'HEAD', url: '/api/sprints' },
        ],
      },
    );
    expect((await run('api_routes', { search: 'sprints' })).data.routes).toEqual([
      'GET /api/sprints',
      'POST /api/sprints/:id/close',
    ]);
    expect((await run('api_routes', { search: 'oauth' })).data.total).toBe(0);
  });

  it('reads at once, with secrets hidden', async () => {
    const { run, proposals } = make({ 'GET /api/sprints': { items: [1], token: 'abc' } });
    const r = await run('relay_api', { method: 'GET', path: '/api/sprints' });
    expect(r.data.json).toEqual({ items: [1], token: '[hidden]' });
    expect(proposals.take()).toBeNull();
  });

  it('parks a change until the yes, and a delete always asks twice', async () => {
    const { run, requests, proposals } = make({});
    await run('relay_api', {
      method: 'POST',
      path: '/api/sprints/s1/close',
      body: { note: 'done' },
      summary_en: 'close sprint 12',
      summary_id: 'tutup sprint 12',
    });
    expect(requests).toEqual([]);
    const p = proposals.take()!;
    expect(p.summary).toEqual({ en: 'close sprint 12', id: 'tutup sprint 12' });
    expect(p.double).toBeUndefined();
    expect(await p.run('id')).toBe('Selesai.');
    expect(requests).toEqual([
      { method: 'POST', path: '/api/sprints/s1/close', body: { note: 'done' } },
    ]);
    await run('relay_api', {
      method: 'DELETE',
      path: '/api/cockpit/workspaces/w1',
      summary_en: 'remove the workspace',
      summary_id: 'hapus workspace',
    });
    expect(proposals.take()!.double).toBe(true);
  });

  it('refuses a change without a plain summary, or with a technical one', async () => {
    const { run, requests, proposals } = make({});
    const base = { method: 'PATCH', path: '/api/settings', body: { aiLanguage: 'id' } };
    expect((await run('relay_api', base)).isError).toBe(true);
    const technical = await run('relay_api', {
      ...base,
      summary_en: 'call PATCH /api/settings',
      summary_id: 'jalankan PATCH /api/settings',
    });
    expect(technical.isError).toBe(true);
    expect(proposals.take()).toBeNull();
    expect(requests).toEqual([]);
  });

  it('refuses secret routes and secret values', async () => {
    const { run, requests, proposals } = make({});
    expect((await run('relay_api', { method: 'GET', path: '/api/ai/accounts' })).isError).toBe(
      true,
    );
    expect(
      (
        await run('relay_api', {
          method: 'PUT',
          path: '/api/settings',
          body: { notion: { token: 'x' } },
        })
      ).isError,
    ).toBe(true);
    expect(requests).toEqual([]);
    expect(proposals.take()).toBeNull();
  });

  it('runs a preview at once with its confirm token, but a preview build still asks', async () => {
    const { run, requests, proposals } = make({
      'POST /api/cards/c1/status/preview': { after: 'Ready', confirmToken: 't1' },
    });
    const r = await run('relay_api', {
      method: 'POST',
      path: '/api/cards/c1/status/preview',
      body: { status: 'Ready' },
    });
    expect(r.data.json).toEqual({ after: 'Ready', confirmToken: 't1' });
    expect(proposals.take()).toBeNull();
    // The token can be sent back in the change call.
    await run('relay_api', {
      method: 'PATCH',
      path: '/api/cards/c1/status',
      body: { status: 'Ready', confirmToken: 't1' },
      summary_en: 'move the card to Ready',
      summary_id: 'pindahkan kartu ke Ready',
    });
    expect(proposals.take()).not.toBeNull();
    requests.length = 0;
    await run('relay_api', {
      method: 'POST',
      path: '/api/builds/preview',
      body: { repo: 'app' },
      summary_en: 'start a preview build',
      summary_id: 'mulai build preview',
    });
    expect(requests).toEqual([]);
    expect(proposals.take()).not.toBeNull();
  });
});

describe('chat_read actions and chat_action', () => {
  const ev = (o: object) => JSON.stringify(o);
  const block = (actions: object[]) => '```relay-actions\n' + JSON.stringify({ actions }) + '\n```';
  const ID = 'session-1-aaaa';
  const sessions = { items: [{ id: ID, title: 'Fix chat', workspaceId: 'w1', waiting: true }] };
  const logWith = (actions: object[], extra: string[] = []) =>
    [
      ev({ k: 'user', text: 'hi' }),
      ev({ k: 'text', text: 'Done.\n\n' + block(actions) }),
      ...extra,
    ].join('\n');
  const acts = [
    { kind: 'reply', label: 'Perbaiki sekarang', text: 'Fix it', mode: 'acceptEdits' },
    { kind: 'run', label: 'Analyze', command: 'pnpm typecheck' },
    { kind: 'run', label: 'Wipe', command: 'rm -rf dist' },
    { kind: 'page', label: 'Pipelines', path: '/pipelines' },
  ];
  const openActs = [
    { kind: 'page', label: 'Pipelines', path: '/pipelines' },
    { kind: 'file', label: 'See it', path: 'src/a.ts' },
    { kind: 'link', label: 'CI', url: 'https://example.com/ci' },
  ];

  it('chat_read lists the actions and a blocked change, without the raw block', async () => {
    const log = logWith(acts, [ev({ k: 'refused', tool: 'Edit', summary: 'a.ts' })]);
    const { run } = make({ '/api/cockpit/sessions': sessions }, { log });
    const r = await run('chat_read', { id: ID });
    expect(r.data.actions[0]).toMatchObject({ n: 1, kind: 'reply', label: 'Perbaiki sekarang' });
    expect(r.data.pending).toEqual([expect.objectContaining({ kind: 'blocked' })]);
    expect(JSON.stringify(r.data.last)).not.toContain('relay-actions');
  });

  it('opens a page, a file and a link at once', async () => {
    const { run, navigation, effects } = make(
      { '/api/cockpit/sessions': sessions },
      { log: logWith(openActs) },
    );
    await run('chat_action', { id: ID, label: 'Pipelines' });
    expect(navigation.take()).toBe('/pipelines');
    await run('chat_action', { id: ID, n: 2 });
    expect(navigation.take()).toBe(`/cockpit?ws=w1&session=${ID}&tab=files&file=src%2Fa.ts`);
    await run('chat_action', { id: ID, n: 3 });
    expect(effects.takeUrl()).toBe('https://example.com/ci');
  });

  it('proposes a reply, switching to Allow everything first, and sends nothing before the yes', async () => {
    const { run, posts, proposals } = make(
      { '/api/cockpit/sessions': sessions },
      { log: logWith(acts, [ev({ k: 'mode', mode: 'ask' })]) },
    );
    await run('chat_action', { id: ID, n: 1 });
    expect(posts).toEqual([]);
    await proposals.take()!.run('en');
    expect(posts.map((p) => p.path)).toEqual([
      `/api/cockpit/sessions/${ID}/input`,
      `/api/cockpit/sessions/${ID}/prompt`,
    ]);
  });

  it('a command waits for the yes, hands it to the tab, and a risky one asks twice', async () => {
    const { run, proposals, effects } = make(
      { '/api/cockpit/sessions': sessions },
      { log: logWith(acts) },
    );
    await run('chat_action', { id: ID, n: 2 });
    const safe = proposals.take()!;
    expect(safe.double).toBeUndefined();
    expect(effects.takeRun()).toBeNull();
    await safe.run('en');
    expect(effects.takeRun()).toEqual({ sessionId: ID, command: 'pnpm typecheck' });
    await run('chat_action', { id: ID, n: 3 });
    expect(proposals.take()!.double).toBe(true);
  });

  it('allow_blocked proposes switching the mode and going ahead', async () => {
    const log = logWith([], [ev({ k: 'refused', tool: 'Edit', summary: 'a.ts' })]);
    const { run, posts, proposals } = make({ '/api/cockpit/sessions': sessions }, { log });
    await run('chat_answer', { id: ID, action: 'allow_blocked' });
    expect(posts).toEqual([]);
    await proposals.take()!.run('id');
    expect(posts[0]).toMatchObject({
      path: `/api/cockpit/sessions/${ID}/input`,
      body: { data: JSON.stringify({ type: 'mode', mode: 'acceptEdits' }) },
    });
    expect(posts).toHaveLength(2);
  });

  it('refuses when the chat has no blocked change or no such action', async () => {
    const { run } = make({ '/api/cockpit/sessions': sessions }, { log: logWith(acts) });
    expect((await run('chat_answer', { id: ID, action: 'allow_blocked' })).isError).toBe(true);
    expect((await run('chat_action', { id: ID, n: 99 })).isError).toBe(true);
  });
});
