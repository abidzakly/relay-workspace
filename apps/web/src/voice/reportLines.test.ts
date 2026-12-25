import { describe, expect, it } from 'vitest';
import { i18n } from '@/i18n';
import { reportLine, reportSentence, spokenTitle, type ReportT } from './reportLines';
import {
  claimFrom,
  claimReports,
  isSpeakerTab,
  REPORT_MAX_AGE_MS,
  useReportQueue,
  type Report,
} from './reportQueue';

const r = (over: Partial<Report> = {}): Report => ({
  type: 'jarvis.report',
  key: 'k1',
  event: 'agentDone',
  title: 'Fix login needs you',
  url: '/cockpit?session=s1',
  say: { name: 'Fix login', outcome: 'needs' },
  at: Date.now(),
  ...over,
});
const tOf = (lang: 'en' | 'id') => i18n.getFixedT(lang) as unknown as ReportT;

describe('reportSentence', () => {
  it('says a chat that needs you or finished, in both languages', () => {
    expect(reportSentence(r(), tOf('en'))).toBe('Fix login needs you.');
    expect(reportSentence(r({ say: { name: 'Fix login', outcome: 'done' } }), tOf('en'))).toBe(
      'Fix login finished.',
    );
    expect(reportSentence(r(), tOf('id'))).toBe('Fix login menunggu Anda.');
  });

  it('says builds, pipelines and MR news', () => {
    const en = tOf('en');
    expect(
      reportSentence(
        r({ event: 'buildFinished', say: { name: 'App staging', outcome: 'failed' } }),
        en,
      ),
    ).toBe('The App staging build failed.');
    expect(
      reportSentence(
        r({ event: 'pipelinePassed', say: { name: 'App merge request 7', outcome: 'passed' } }),
        en,
      ),
    ).toBe('The pipeline of App merge request 7 passed.');
    expect(
      reportSentence(r({ event: 'approved', say: { name: 'Login fix', who: 'budi' } }), en),
    ).toBe('budi approved Login fix.');
    expect(reportSentence(r({ event: 'merged', say: { name: 'Login fix' } }), en)).toBe(
      'Login fix was merged.',
    );
  });

  it('without a spoken name it says the title, without emoji or symbols', () => {
    expect(
      reportSentence(r({ event: 'slaWarn', say: undefined, title: '⏰ SLA · Card A' }), tOf('en')),
    ).toBe('SLA, Card A.');
    expect(spokenTitle('✅ App v1.2 uploaded — Send to QA')).toBe(
      'App v1.2 uploaded — Send to QA.',
    );
  });
});

describe('reportLine', () => {
  it('says up to three reports in full, then counts the rest', () => {
    const items = [1, 2, 3, 4, 5].map((n) =>
      r({ key: `k${n}`, say: { name: `Chat ${n}`, outcome: 'done' } }),
    );
    expect(reportLine(items.slice(0, 2), tOf('en'))).toBe('Chat 1 finished. Chat 2 finished.');
    expect(reportLine(items, tOf('en'))).toBe(
      'Chat 1 finished. Chat 2 finished. Chat 3 finished. And 2 more updates.',
    );
    expect(reportLine(items.slice(0, 4), tOf('en'))).toMatch(/And one more update\.$/);
  });
});

describe('report queue', () => {
  it('keeps one of each report and drops old ones when taken', () => {
    const q = useReportQueue.getState();
    q.take();
    const now = Date.now();
    q.push(r({ key: 'a', at: now }));
    q.push(r({ key: 'a', at: now }));
    q.push(r({ key: 'old', at: now - REPORT_MAX_AGE_MS - 1 }));
    q.push(r({ key: 'b', at: now }));
    useReportQueue.getState().drop(['b']);
    expect(
      useReportQueue
        .getState()
        .take(now)
        .map((x) => x.key),
    ).toEqual(['a']);
    expect(useReportQueue.getState().items).toEqual([]);
  });
});

describe('isSpeakerTab', () => {
  it('the focused tab speaks; else the most recently used one, ties to the smaller id', () => {
    const others = new Map([
      ['b', 200],
      ['c', 100],
    ]);
    expect(isSpeakerTab({ tab: 'a', at: 50, focused: true }, others)).toBe(true);
    expect(isSpeakerTab({ tab: 'a', at: 150, focused: false }, others)).toBe(false);
    expect(isSpeakerTab({ tab: 'a', at: 300, focused: false }, others)).toBe(true);
    expect(isSpeakerTab({ tab: 'a', at: 200, focused: false }, others)).toBe(true);
    expect(isSpeakerTab({ tab: 'z', at: 200, focused: false }, others)).toBe(false);
  });
});

describe('claimReports', () => {
  it('two tabs claiming the same reports: each report goes to exactly one', async () => {
    const m = new Map<string, string>();
    const store = {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
    };
    const [a, b] = await Promise.all([
      claimReports(['r1', 'r2'], store),
      claimReports(['r2', 'r3'], store),
    ]);
    expect([...a, ...b].sort()).toEqual(['r1', 'r2', 'r3']);
    expect(await claimReports(['r1', 'r3'], store)).toEqual([]);
  });

  it('forgets said reports after ten minutes', () => {
    const { record } = claimFrom({}, ['x'], 0);
    expect(claimFrom(record, ['x'], 5 * 60_000).mine).toEqual([]);
    expect(claimFrom(record, ['x'], 10 * 60_000).mine).toEqual(['x']);
  });
});
