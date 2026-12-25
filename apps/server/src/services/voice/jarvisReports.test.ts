import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppEvent, NotificationEvent } from '@relay/shared';
import { openDatabase, runMigrations, type AppDb } from '../../db';
import { EventBus } from '../../sync/eventBus';
import { Notifier } from '../notifier';
import { buildFinishedCandidate, qualifyWebhook, type Candidate } from '../notificationRules';
import { JarvisQuiets } from './jarvisQuiets';
import { JarvisReports } from './jarvisReports';
import type { VoiceSettings } from './voiceStore';

/** A settings row store in memory, as `ConfigStore` gives the voice code. */
const memState = () => {
  const m = new Map<string, unknown>();
  return {
    getState: <T>(k: string) => m.get(k) as T | undefined,
    setState: (k: string, v: unknown) => void m.set(k, v),
  };
};

const chat = (over: Partial<Candidate> = {}): Candidate => ({
  event: 'agentDone',
  key: 'agent:s1:1',
  ttlMs: 60_000,
  title: 'Fix login needs you',
  body: 'The agent is waiting for you.',
  url: '/cockpit?session=s1',
  tag: 'agent-s1',
  repoId: null,
  subject: { kind: 'session', sessionId: 's1', hasFiles: false },
  say: { name: 'Fix login', outcome: 'needs' },
  ...over,
});

function setup(settings: Partial<VoiceSettings> = {}) {
  let now = 1_000_000;
  const clock = () => now;
  const quiets = new JarvisQuiets(memState(), clock);
  const s = {
    enabled: true,
    setupDone: true,
    reports: true,
    reportsOff: ['meetingTomorrow', 'meetingDay'] as NotificationEvent[],
    ...settings,
  } as VoiceSettings;
  const said: Extract<AppEvent, { type: 'jarvis.report' }>[] = [];
  const reports = new JarvisReports({
    store: { getSettings: () => s, quiets },
    bus: {
      emit: (e: AppEvent) => {
        if (e.type === 'jarvis.report') said.push(e);
      },
    },
    now: clock,
  });
  return { reports, said, quiets, s, tick: (ms: number) => (now += ms) };
}

describe('JarvisReports', () => {
  it('sends a report with the spoken name', () => {
    const { reports, said } = setup();
    reports.hear(chat());
    expect(said).toHaveLength(1);
    expect(said[0]).toMatchObject({
      event: 'agentDone',
      key: 'agent:s1:1',
      url: '/cockpit?session=s1',
      say: { name: 'Fix login', outcome: 'needs' },
    });
  });

  it('says nothing when Jarvis is off, not set up, or reports are off', () => {
    for (const s of [{ enabled: false }, { setupDone: false }, { reports: false }]) {
      const { reports, said } = setup(s);
      reports.hear(chat());
      expect(said).toHaveLength(0);
    }
  });

  it('skips a kind of news that is switched off', () => {
    const { reports, said } = setup({ reportsOff: ['agentDone'] });
    reports.hear(chat());
    reports.hear(chat({ event: 'meetingStarted', key: 'm1', subject: null }));
    expect(said.map((r) => r.event)).toEqual(['meetingStarted']);
  });

  it('says the same report once inside its window', () => {
    const { reports, said, tick } = setup();
    reports.hear(chat());
    reports.hear(chat());
    expect(said).toHaveLength(1);
    tick(11 * 60_000);
    reports.hear(chat());
    expect(said).toHaveLength(2);
  });

  it('keeps quiet about a quieted chat until the quiet ends', () => {
    const { reports, said, quiets, tick } = setup();
    quiets.add('session:s1', 'Fix login');
    reports.hear(chat());
    reports.hear(
      chat({ key: 'x', subject: { kind: 'session', sessionId: 's2', hasFiles: false } }),
    );
    expect(said.map((r) => r.key)).toEqual(['x']);
    tick(24 * 3_600_000 + 1);
    reports.hear(chat({ key: 'agent:s1:2' }));
    expect(said.map((r) => r.key)).toEqual(['x', 'agent:s1:2']);
  });

  it("a quieted MR's merge ends the quiet and is not said", () => {
    const { reports, said, quiets } = setup();
    quiets.add('mr:app:42', 'Login fix');
    const mr = {
      kind: 'mr' as const,
      repoId: 'app',
      iid: 42,
      discussionId: null,
      pipelineId: null,
    };
    reports.hear(chat({ event: 'comment', key: 'c1', subject: mr }));
    reports.hear(chat({ event: 'merged', key: 'm1', subject: mr }));
    expect(said).toHaveLength(0);
    expect(quiets.list()).toEqual([]);
    reports.hear(chat({ event: 'comment', key: 'c2', subject: mr }));
    expect(said.map((r) => r.key)).toEqual(['c2']);
  });
});

describe('JarvisQuiets', () => {
  it('lasts at most a day, renews, and can be lifted', () => {
    let now = 0;
    const q = new JarvisQuiets(memState(), () => now);
    expect(q.add('session:a', 'A', 48 * 3_600_000).until).toBe(24 * 3_600_000);
    q.add('session:a', 'A again', 3_600_000);
    expect(q.list()).toEqual([{ key: 'session:a', label: 'A again', until: 3_600_000 }]);
    expect(q.remove('session:a')?.label).toBe('A again');
    expect(q.remove('session:a')).toBeNull();
    q.add('session:b', 'B', 60_000);
    now = 60_001;
    expect(q.has('session:b')).toBe(false);
  });
});

describe('Notifier → Jarvis', () => {
  let dir: string;
  let app: AppDb;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'jarvis-reports-'));
    app = openDatabase(join(dir, 'app.db'));
    runMigrations(app);
  });
  afterEach(() => {
    app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const notifier = (events: NotificationEvent[], heard: Candidate[], bus = new EventBus()) =>
    new Notifier({
      config: {
        getGlobalStored: () => ({ notifications: { events, ignoreOwn: true } }) as never,
        getRepoPublic: () => null as never,
        listRepos: () => [],
      },
      store: app,
      bus,
      channels: [],
      log: { debug() {}, info() {}, warn() {}, error() {} } as never,
      jarvis: { hear: (c) => void heard.push(c) },
    });

  it('Jarvis hears a candidate even when its notification toggle is off; nothing is sent', () => {
    const heard: Candidate[] = [];
    const bus = new EventBus();
    const sent: string[] = [];
    bus.on('notification', (e) => void sent.push(e.event));
    notifier([], heard, bus).notifyCockpit(chat());
    expect(heard.map((c) => c.event)).toEqual(['agentDone']);
    expect(sent).toEqual([]);
  });

  it('with the toggle on the notification is sent as before, once', () => {
    const heard: Candidate[] = [];
    const bus = new EventBus();
    const sent: string[] = [];
    bus.on('notification', (e) => void sent.push(e.event));
    const n = notifier(['agentDone'], heard, bus);
    n.notifyCockpit(chat());
    n.notifyCockpit(chat());
    expect(sent).toEqual(['agentDone']);
    expect(heard).toHaveLength(2); // Jarvis keeps its own dedupe
  });

  it('a throwing Jarvis never costs the notification', () => {
    const bus = new EventBus();
    const sent: string[] = [];
    bus.on('notification', (e) => void sent.push(e.event));
    const n = new Notifier({
      config: {
        getGlobalStored: () =>
          ({ notifications: { events: ['agentDone'], ignoreOwn: true } }) as never,
        getRepoPublic: () => null as never,
        listRepos: () => [],
      },
      store: app,
      bus,
      channels: [],
      log: { debug() {}, info() {}, warn() {}, error() {} } as never,
      jarvis: {
        hear: () => {
          throw new Error('boom');
        },
      },
    });
    n.notifyCockpit(chat());
    expect(sent).toEqual(['agentDone']);
  });
});

describe('buildFinishedCandidate', () => {
  it('names the repo and what was built, with the outcome', () => {
    const base = { jobId: 'j1', repoId: 'app', repoName: 'App', what: 'staging', error: null };
    expect(buildFinishedCandidate({ ...base, status: 'succeeded' })).toMatchObject({
      event: 'buildFinished',
      key: 'build:j1',
      subject: { kind: 'job', jobId: 'j1' },
      say: { name: 'App staging', outcome: 'passed' },
    });
    expect(
      buildFinishedCandidate({ ...base, status: 'failed', error: 'Gradle failed' }),
    ).toMatchObject({ body: 'Gradle failed', say: { outcome: 'failed' } });
    expect(buildFinishedCandidate({ ...base, status: 'cancelled' }).say?.outcome).toBe('stopped');
  });
});

describe('pipeline notices', () => {
  const ctx = {
    repo: { id: 'app', name: 'App', reviewers: [], approvalMode: 'api' as never },
    me: 'me',
    ignoreOwn: true,
    mr: null,
    repliesToExisting: false,
    pipelineMrs: [{ iid: 7, title: 'Login fix' }],
  };
  const ev = (status: string) => ({
    kind: 'pipeline' as const,
    projectId: 1,
    pipelineId: 99,
    status,
    ref: 'feat/login',
    tag: false,
    mrIid: 7,
    webUrl: null,
  });

  it('a passed pipeline of a tracked open MR is a pipelinePassed notice', () => {
    const [c] = qualifyWebhook(ev('success'), ctx);
    expect(c).toMatchObject({
      event: 'pipelinePassed',
      key: 'pipelinePassed:app:99',
      say: { name: 'App merge request 7', outcome: 'passed' },
    });
  });

  it('a failed one is still pipelineFailed; other statuses and untracked MRs say nothing', () => {
    expect(qualifyWebhook(ev('failed'), ctx)[0]?.event).toBe('pipelineFailed');
    expect(qualifyWebhook(ev('running'), ctx)).toEqual([]);
    expect(qualifyWebhook(ev('success'), { ...ctx, pipelineMrs: [] })).toEqual([]);
  });
});

describe('spoken MR names', () => {
  it('an MR Relay has not cached is "<repo> merge request <iid>", not "!7"', () => {
    const ctx = {
      repo: { id: 'demo', name: 'Demo App', reviewers: [], approvalMode: 'api' as never },
      me: 'me',
      ignoreOwn: true,
      mr: null,
      repliesToExisting: false,
      pipelineMrs: [],
    };
    const [c] = qualifyWebhook(
      {
        kind: 'note',
        projectId: 1,
        noteId: 5,
        noteableType: 'MergeRequest',
        mrIid: 7,
        author: 'budi',
        body: 'hi',
        system: false,
        discussionId: 'd',
        createdAt: undefined,
        updatedAt: undefined,
        action: undefined,
      } as never,
      ctx,
    );
    expect(c?.say).toEqual({ name: 'Demo App merge request 7', who: 'budi' });
  });
});
