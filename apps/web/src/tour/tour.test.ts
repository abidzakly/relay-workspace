import { describe, expect, it } from 'vitest';
import type { ShowcaseState } from '@relay/shared';
import { chapterState, resumeStep, shouldAutoOpen } from './progress';
import { anchorId } from './anchors';
import { emitTour, useTourBus } from './tourBus';
import { buildChapters } from './chapters';

const state = (over: Partial<ShowcaseState> = {}): ShowcaseState => ({
  seen: false,
  chapters: {},
  ...over,
});

describe('progress', () => {
  it('an untouched chapter is todo and the tour opens by itself', () => {
    expect(chapterState(state(), 'cockpit')).toBe('todo');
    expect(shouldAutoOpen(state(), ['cockpit'])).toBe(true);
  });
  it('the old seen flag counts every chapter as skipped and never auto-opens', () => {
    const s = state({ seen: true });
    expect(chapterState(s, 'cockpit')).toBe('skipped');
    expect(shouldAutoOpen(s, ['cockpit'])).toBe(false);
  });
  it('a chapter entry wins over the seen flag, so replay can mark one done', () => {
    const s = state({ seen: true, chapters: { plan: { status: 'done', step: 0, at: 1 } } });
    expect(chapterState(s, 'plan')).toBe('done');
  });
  it('only a started chapter has a resume step', () => {
    const s = state({
      chapters: {
        a: { status: 'started', step: 3, at: 1 },
        b: { status: 'done', step: 5, at: 1 },
      },
    });
    expect(resumeStep(s, 'a')).toBe(3);
    expect(resumeStep(s, 'b')).toBe(0);
    expect(resumeStep(s, 'c')).toBe(0);
  });
  it('does not auto-open once every chapter was touched', () => {
    const s = state({ chapters: { a: { status: 'done', step: 0, at: 1 } } });
    expect(shouldAutoOpen(s, ['a'])).toBe(false);
  });
});

describe('anchors', () => {
  it('picks the id for the home mode', () => {
    const a = { scene: 'scene:board', classic: 'nav:board' };
    expect(anchorId(a, 'scene')).toBe('scene:board');
    expect(anchorId(a, 'classic')).toBe('nav:board');
  });
});

describe('tour bus', () => {
  it('remembers an emitted event until reset', () => {
    useTourBus.getState().reset();
    expect(useTourBus.getState().seen.has('palette.open')).toBe(false);
    emitTour('palette.open');
    expect(useTourBus.getState().seen.has('palette.open')).toBe(true);
    useTourBus.getState().reset();
    expect(useTourBus.getState().seen.size).toBe(0);
  });
});

describe('chapters', () => {
  const all = {
    features: {
      mrInbox: true,
      codeReview: true,
      reviews: true,
      cockpit: true,
      board: true,
      builds: true,
    },
    unsupported: new Set<string>(),
    voiceOn: false,
  };
  it('leaves out steps of switched-off features and empty chapters', () => {
    const ids = buildChapters({ ...all, features: { board: true } }).map((c) => c.id);
    expect(ids).toEqual(['around', 'plan', 'assistant', 'finish']);
    const plan = buildChapters({ ...all, features: { board: true } }).find((c) => c.id === 'plan');
    expect(plan?.steps.map((s) => s.id)).toEqual(['board']);
  });
  it('leaves out a feature this machine cannot run', () => {
    const chs = buildChapters({ ...all, unsupported: new Set(['builds']) });
    expect(chs.find((c) => c.id === 'ship')).toBeUndefined();
  });
  it('offers the mute mission only when voice is on', () => {
    const off = buildChapters(all).find((c) => c.id === 'assistant');
    expect(off?.steps.map((s) => s.id)).toEqual(['voiceSetup']);
    const on = buildChapters({ ...all, voiceOn: true }).find((c) => c.id === 'assistant');
    expect(on?.steps.map((s) => s.id)).toEqual(['mute']);
  });
  it('every step id is unique, so copy keys cannot clash', () => {
    const ids = buildChapters({
      ...all,
      voiceOn: true,
      features: Object.fromEntries(
        [
          'testBench',
          'release',
          'pipelines',
          'promote',
          'builds',
          'sprints',
          'calendar',
          'kpi',
          'syncHealth',
          'reader',
          'board',
          'cockpit',
          'mrInbox',
          'codeReview',
          'reviews',
        ].map((f) => [f, true]),
      ),
    }).flatMap((c) => c.steps.map((s) => s.id));
    expect(new Set(ids).size).toBe(ids.length);
  });
});
