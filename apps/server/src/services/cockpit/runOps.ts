import { spawn } from 'node:child_process';
import type { WsRunResult } from '@relay/shared';
import { childEnv } from '../gitExec';

const RUN_TIMEOUT_MS = 5 * 60_000;
const OUTPUT_MAX = 256 * 1024;

/**
 * Runs one shell command the user typed or clicked in the Cockpit run bar, in the workspace, through their login shell
 * (so their PATH, ssh-agent and git credential helpers apply). No stdin: a prompt fails fast instead of hanging, and
 * `childEnv` sets `GIT_TERMINAL_PROMPT=0` and drops Relay's own secrets.
 */
export function wsRun(cwd: string, command: string): Promise<WsRunResult> {
  const started = Date.now();
  return new Promise((resolveP) => {
    const shell = process.env.SHELL || '/bin/zsh';
    const child = spawn(shell, ['-lc', command], {
      cwd,
      env: childEnv(cwd),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    let output = '';
    let truncated = false;
    let timedOut = false;
    const take = (chunk: Buffer) => {
      if (truncated) return;
      const text = chunk.toString('utf8');
      if (output.length + text.length > OUTPUT_MAX) {
        output += text.slice(0, OUTPUT_MAX - output.length);
        truncated = true;
      } else output += text;
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const killGroup = () => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup();
    }, RUN_TIMEOUT_MS);
    const done = (exitCode: number | null, extra = '') => {
      clearTimeout(timer);
      resolveP({
        command,
        exitCode: timedOut ? null : exitCode,
        output: output + extra,
        timedOut,
        truncated,
        ms: Date.now() - started,
      });
    };
    child.on('error', (e) => done(127, `${output ? '\n' : ''}${e.message}`));
    child.on('close', (code) => done(code));
  });
}
