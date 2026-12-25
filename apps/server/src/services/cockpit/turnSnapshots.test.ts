import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyFiles, checkFiles, headOf } from './turnSnapshots';
import { checkpoint } from './workspaceFs';

const env = {
  ...process.env,
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t',
};
const sh = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
const WS = 'ws-test';

let repo: string;
let remote: string;
const write = (name: string, body: string) => writeFileSync(join(repo, name), body);
const read = (name: string) => readFileSync(join(repo, name), 'utf8');
const snap = async () => ({ n: await checkpoint(repo, WS), head: await headOf(repo) });

beforeEach(() => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'cockpit-snap-')));
  remote = join(base, 'remote.git');
  repo = join(base, 'app');
  sh(base, 'init', '-q', '--bare', '-b', 'main', remote);
  sh(base, 'init', '-q', '-b', 'main', repo);
  write('.gitignore', 'build/\n');
  write('a.txt', 'one\n');
  sh(repo, 'add', '.');
  sh(repo, 'commit', '-q', '-m', 'first');
  sh(repo, 'remote', 'add', 'origin', remote);
  sh(repo, 'push', '-q', '-u', 'origin', 'main');
  sh(repo, 'checkout', '-q', '-b', 'feat/x');
  sh(repo, 'push', '-q', '-u', 'origin', 'feat/x');
});

describe('turn snapshots', () => {
  it('restores the files of a checkpoint: changes undone, new files removed, ignored ones kept', async () => {
    const cp = await snap();
    write('a.txt', 'changed\n');
    write('new.txt', 'new\n');
    execFileSync('mkdir', ['-p', join(repo, 'build')]);
    write('build/out.js', 'x');
    const check = await checkFiles(repo, WS, cp);
    expect(check).toMatchObject({ available: true, dirty: true, dropped: 0, canReset: false });
    await applyFiles(repo, WS, cp, 'restore');
    expect(read('a.txt')).toBe('one\n');
    expect(existsSync(join(repo, 'new.txt'))).toBe(false);
    expect(existsSync(join(repo, 'build/out.js'))).toBe(true);
    expect((await checkFiles(repo, WS, cp)).dirty).toBe(false);
  });

  it('commits made after it: kept on restore, dropped on reset, pushed ones flagged', async () => {
    const cp = await snap();
    write('a.txt', 'two\n');
    sh(repo, 'commit', '-q', '-am', 'second');
    sh(repo, 'push', '-q');
    write('a.txt', 'three\n');
    sh(repo, 'commit', '-q', '-am', 'third');
    const check = await checkFiles(repo, WS, cp);
    expect(check).toMatchObject({
      dropped: 2,
      restored: 0,
      pushed: true,
      canReset: true,
      branch: 'feat/x',
    });
    const tip = sh(repo, 'rev-parse', 'HEAD');
    await applyFiles(repo, WS, cp, 'restore');
    expect(sh(repo, 'rev-parse', 'HEAD')).toBe(tip);
    expect(read('a.txt')).toBe('one\n');
    await applyFiles(repo, WS, cp, 'reset');
    expect(sh(repo, 'rev-parse', 'HEAD')).toBe(cp.head);
    expect(sh(repo, 'status', '--porcelain')).toBe('');
  });

  it('never moves the default branch back', async () => {
    sh(repo, 'checkout', '-q', 'main');
    const cp = await snap();
    write('a.txt', 'two\n');
    sh(repo, 'commit', '-q', '-am', 'second');
    expect((await checkFiles(repo, WS, cp)).canReset).toBe(false);
    await expect(applyFiles(repo, WS, cp, 'reset')).rejects.toThrow(/does not move main/);
  });

  it('reports a missing checkpoint as unavailable', async () => {
    expect((await checkFiles(repo, WS, { n: 99, head: null })).available).toBe(false);
    expect((await checkFiles(repo, WS, null)).available).toBe(false);
  });
});
