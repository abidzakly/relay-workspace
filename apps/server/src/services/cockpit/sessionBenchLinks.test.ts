import { describe, expect, it } from 'vitest';
import { SessionBenchLinks } from './sessionBenchLinks';

function store(initial?: unknown) {
  let saved: unknown = initial;
  const links = new SessionBenchLinks({ load: () => saved, save: (v) => (saved = v) });
  return { links, saved: () => saved };
}

describe('SessionBenchLinks', () => {
  it('keeps a link across a restart', () => {
    const a = store();
    a.links.set('s1', { repoId: 'app', branch: 'feat/x' });
    const b = new SessionBenchLinks({ load: () => a.saved(), save: () => {} });
    expect(b.get('s1')).toEqual({ repoId: 'app', branch: 'feat/x' });
  });

  it('ignores a broken row', () => {
    expect(store({ s1: { repoId: '' } }).links.get('s1')).toBeUndefined();
  });

  it('drops links of ended sessions, and clears the row when none are left', () => {
    const { links, saved } = store();
    links.set('s1', { repoId: 'app', branch: 'a' });
    links.set('s2', { repoId: 'app', branch: 'b' });
    links.prune(new Set(['s2']));
    expect(links.get('s1')).toBeUndefined();
    expect(links.get('s2')).toBeDefined();
    links.prune(new Set());
    expect(saved()).toBeUndefined();
  });
});
