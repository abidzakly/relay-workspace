import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { pullBlock, RemoteWatch, tagOf } from './remote';

describe('pullBlock', () => {
  it('blocks a checkout with its own commits', () => {
    expect(pullBlock(1, ['a.ts'], [])).toBe('diverged');
  });
  it('blocks local edits to files the update changes, not to others', () => {
    expect(pullBlock(0, ['a.ts', 'b.ts'], ['b.ts'])).toBe('dirty');
    expect(pullBlock(0, ['a.ts'], ['c.ts'])).toBeNull();
  });
});

describe('tagOf', () => {
  it('reads the release tag from a version label', () => {
    expect(tagOf('v0.19.0')).toBe('v0.19.0');
    expect(tagOf('v0.18.0-82-gf8b5b8d')).toBe('v0.18.0');
  });
  it('has no tag for a bare commit or nothing', () => {
    expect(tagOf('f8b5b8d')).toBeNull();
    expect(tagOf(null)).toBeNull();
    expect(tagOf('')).toBeNull();
  });
});

describe('RemoteWatch', () => {
  const dir = mkdtempSync(join(tmpdir(), 'relay-remote-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
      cwd,
      encoding: 'utf8',
    });

  it('fetches the upstream and counts what the checkout lacks', async () => {
    const origin = join(dir, 'origin');
    git(dir, 'init', '-q', '-b', 'main', origin);
    writeFileSync(join(origin, 'a.ts'), '1');
    git(origin, 'add', '.');
    git(origin, 'commit', '-qm', 'first');
    const clone = join(dir, 'clone');
    git(dir, 'clone', '-q', origin, clone);
    writeFileSync(join(origin, 'a.ts'), '2');
    git(origin, 'commit', '-qam', 'second');

    const w = new RemoteWatch();
    const before = await w.state(clone, []);
    expect(before?.behind).toBe(0);

    await w.fetch(clone, true);
    const after = await w.state(clone, []);
    expect(after).toMatchObject({ upstream: 'origin/main', behind: 1, ahead: 0, blocked: null });
    expect(after?.changed).toEqual(['a.ts']);
    expect(after?.commits.map((c) => c.subject)).toEqual(['second']);
    expect(after?.fetchError).toBeNull();
    expect((await w.state(clone, ['a.ts']))?.blocked).toBe('dirty');
  });

  it('fetches a release tag pushed after its commit was already pulled', async () => {
    const origin = join(dir, 'origin-tag');
    git(dir, 'init', '-q', '-b', 'main', origin);
    writeFileSync(join(origin, 'a.ts'), '1');
    git(origin, 'add', '.');
    git(origin, 'commit', '-qm', 'release notes');
    const clone = join(dir, 'clone-tag');
    git(dir, 'clone', '-q', origin, clone);
    git(origin, 'tag', '-a', 'v0.1.0', '-m', 'v0.1.0');

    const w = new RemoteWatch();
    expect((await w.state(clone, []))?.tag).toBeNull();
    await w.fetch(clone, true);
    expect((await w.state(clone, []))?.tag).toBe('v0.1.0');
  });
});
