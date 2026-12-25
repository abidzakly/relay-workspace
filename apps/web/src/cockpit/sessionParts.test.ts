import { describe, expect, it } from 'vitest';
import { baseTitle, partState, partsOf, shownPartState, type PartFields } from './sessionParts';

const s = (id: string, startedAt: number, extra: Partial<PartFields> = {}): PartFields => ({
  id,
  state: 'idle',
  startedAt,
  ...extra,
});
const ref = (id: string) => ({ id, title: id });

describe('partsOf', () => {
  it('numbers a chain of three by start time, the newest live', () => {
    const list = [
      s('c', 3, { continuedFrom: ref('b') }),
      s('a', 1, { continuedIn: ref('b') }),
      s('b', 2, { continuedFrom: ref('a'), continuedIn: ref('c') }),
    ];
    const parts = partsOf(list);
    expect(parts.get('a')).toMatchObject({ n: 1, total: 3 });
    expect(parts.get('b')).toMatchObject({ n: 2, total: 3 });
    expect(parts.get('c')?.chain.live.id).toBe('c');
    expect(parts.get('a')?.chain).toBe(parts.get('c')?.chain);
  });

  it('after Go back the earlier part is live', () => {
    const list = [
      s('a', 1, { cameBackFrom: ref('b') }),
      // The split store after Go back: b points back at a and is kept to read.
      s('b', 2, { continuedFrom: ref('a'), continuedIn: ref('a') }),
    ];
    const parts = partsOf(list);
    expect(parts.get('b')?.chain.live.id).toBe('a');
    expect(parts.get('b')).toMatchObject({ n: 2, total: 2 });
  });

  it('a lone session is part 1 of 1; links to sessions not listed are ignored', () => {
    const parts = partsOf([s('x', 1, { continuedFrom: ref('gone') })]);
    expect(parts.get('x')).toMatchObject({ n: 1, total: 1 });
    expect(parts.get('x')?.chain.live.id).toBe('x');
  });
});

describe('partState', () => {
  it('moved wins over paused; exited is paused or ended', () => {
    expect(partState({ state: 'exited', restorable: true, continuedIn: ref('b') })).toBe('moved');
    expect(partState({ state: 'exited', restorable: true })).toBe('paused');
    expect(partState({ state: 'exited' })).toBe('ended');
    expect(partState({ state: 'running' })).toBe('active');
  });
});

describe('shownPartState', () => {
  it('draws a paused part as active; moved and ended keep their state', () => {
    expect(shownPartState({ state: 'exited', restorable: true })).toBe('active');
    expect(shownPartState({ state: 'exited', restorable: true, continuedIn: ref('b') })).toBe(
      'moved',
    );
    expect(shownPartState({ state: 'exited' })).toBe('ended');
    expect(shownPartState({ state: 'running' })).toBe('active');
  });
});

describe('baseTitle', () => {
  it('drops the old split suffix only at the end', () => {
    expect(baseTitle('{MO} Notification mobile apps --> list · cont.')).toBe(
      '{MO} Notification mobile apps --> list',
    );
    expect(baseTitle('Plan · run')).toBe('Plan');
    expect(baseTitle('run · cont. more')).toBe('run · cont. more');
  });
});
