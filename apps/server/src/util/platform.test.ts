import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { IS_WINDOWS, stopTree } from './platform';

const exited = (child: ReturnType<typeof spawn>) =>
  new Promise<NodeJS.Signals | null>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) resolve(child.signalCode);
    else child.once('exit', (_code, sig) => resolve(sig));
  });

describe.skipIf(IS_WINDOWS)('stopTree', () => {
  it('stops a child that exits on SIGTERM', async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      detached: true,
      stdio: 'ignore',
    });
    stopTree(child, 200);
    expect(await exited(child)).toBe('SIGTERM');
  });

  it('kills a child that ignores SIGTERM once the grace period is over', async () => {
    const child = spawn(
      process.execPath,
      [
        '-e',
        "process.on('SIGTERM', () => {}); process.stdout.write('ready'); setInterval(() => {}, 1000)",
      ],
      { detached: true, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    await new Promise<void>((resolve) => child.stdout!.once('data', () => resolve()));
    stopTree(child, 200);
    expect(await exited(child)).toBe('SIGKILL');
  });
});
