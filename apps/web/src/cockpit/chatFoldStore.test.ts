import { describe, expect, it } from 'vitest';
import { readFolds, useChatFolds } from './chatFoldStore';

describe('useChatFolds', () => {
  it('folds and unfolds a project, and opening an open one changes nothing', () => {
    useChatFolds.getState().toggleProject('p1');
    expect(useChatFolds.getState().closedProjects).toEqual({ p1: true });
    const before = useChatFolds.getState().closedProjects;
    useChatFolds.getState().openProject('p2');
    expect(useChatFolds.getState().closedProjects).toBe(before);
    useChatFolds.getState().openProject('p1');
    expect(useChatFolds.getState().closedProjects).toEqual({});
  });
});

describe('readFolds', () => {
  it('keeps only ids set to true', () => {
    expect(readFolds({ p1: true, p2: 'x', p3: false })).toEqual({ p1: true });
  });

  it('reads saved data of the wrong shape as none folded', () => {
    expect(readFolds(['p1'])).toEqual({});
    expect(readFolds('p1')).toEqual({});
    expect(readFolds(undefined)).toEqual({});
  });
});
