import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import type { AgentReachInstallResult, AgentReachStatus } from '@relay/shared';
import { envPath, IS_WINDOWS } from '../../util/platform';

/**
 * Agent Reach (https://github.com/Panniantong/Agent-Reach): a read-only CLI that lets an agent read links the web
 * fetch cannot (X, Reddit, YouTube subtitles, Bilibili, GitHub, …). Relay finds it on the host, tells Claude chats to
 * use it for pasted links, pre-allows its commands, and can install or update it when the user asks in Settings.
 * Logins are Agent Reach's own business (it copies a site's login from the user's Chrome); Relay never handles them.
 */

const EXE = IS_WINDOWS ? 'agent-reach.exe' : 'agent-reach';
const UV_EXE = IS_WINDOWS ? 'uv.exe' : 'uv';
const ZIP = 'https://github.com/Panniantong/Agent-Reach/releases/latest/download/agent-reach.zip';
const STATUS_TTL_MS = 60_000;
const INSTALL_TIMEOUT_MS = 10 * 60_000;
const LOG_MAX = 20_000;

/** `uv tool` puts its commands here; it may be missing from the PATH a GUI-started process sees. */
const localBin = () => join(homedir(), '.local', 'bin');

function findOnPath(exe: string): string | null {
  const dirs = [...envPath().split(delimiter).filter(Boolean), localBin()];
  for (const d of dirs) {
    const p = join(d, exe);
    if (existsSync(p)) return p;
  }
  return null;
}

/** The command a session runs: the bare name when it is on PATH, else its full path. Null = not installed. */
export function agentReachCommand(): string | null {
  const onPath = envPath()
    .split(delimiter)
    .filter(Boolean)
    .some((d) => existsSync(join(d, EXE)));
  if (onPath) return 'agent-reach';
  const local = join(localBin(), EXE);
  return existsSync(local) ? local : null;
}

/** What a Claude session is told when Agent Reach is installed. */
export function agentReachPrompt(command: string): string {
  return `Agent Reach is installed (command: \`${command}\`). When the user pastes a link, read what it points to before answering. For X/Twitter, Reddit, YouTube, Bilibili, Xiaohongshu, Instagram, Facebook, LinkedIn, V2EX and GitHub links, run \`${command} read <url>\` (YouTube subtitles: \`${command} youtube subtitle <url>\`). For other pages, use your own web fetch first and \`${command} read <url>\` when it fails or misses the body. \`${command} channels\` lists what it can do. It is read-only: never use it to post, comment or log in, and never ask for a password; on NEED_LOGIN tell the user to run \`agent-reach login <channel>\` in their own terminal.`;
}

function run(
  file: string,
  args: string[],
  timeoutMs: number,
): Promise<{ ok: boolean; out: string; err: string; code: number | null }> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: timeoutMs, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const e = error as (NodeJS.ErrnoException & { code?: unknown }) | null;
        resolve({
          ok: !e,
          out: stdout ?? '',
          err: stderr || (e ? e.message : ''),
          code: e ? (typeof e.code === 'number' ? e.code : null) : 0,
        });
      },
    );
  });
}

let cached: { at: number; value: AgentReachStatus } | null = null;
let installing: Promise<AgentReachInstallResult> | null = null;

const parse = (s: string): Record<string, unknown> | null => {
  try {
    return JSON.parse(s.trim().split('\n').pop() ?? '') as Record<string, unknown>;
  } catch {
    try {
      return JSON.parse(s) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
};

export async function agentReachStatus(refresh = false): Promise<AgentReachStatus> {
  if (!refresh && cached && Date.now() - cached.at < STATUS_TTL_MS) return cached.value;
  const bin = findOnPath(EXE);
  let value: AgentReachStatus;
  if (!bin) {
    value = { installed: false, version: null, channels: [], installing: installing !== null };
  } else {
    const v = parse((await run(bin, ['version'], 10_000)).out);
    const version =
      ((v?.result as { version?: unknown } | undefined)?.version as string | undefined) ?? null;
    const c = parse((await run(bin, ['channels'], 15_000)).out);
    const channels = Array.isArray(c?.channels)
      ? (c.channels as { name?: unknown; level?: unknown; login?: unknown }[])
          .filter((x) => typeof x.name === 'string')
          .map((x) => ({
            name: x.name as string,
            level: typeof x.level === 'string' ? x.level : 'default',
            login: Boolean(x.login),
          }))
      : [];
    value = { installed: true, version, channels, installing: installing !== null };
  }
  cached = { at: Date.now(), value };
  return value;
}

/**
 * Installs Agent Reach (uv first when missing), or updates it when it is there. Only on the user's click in Settings;
 * one run at a time. Returns the combined log, cut to its end.
 */
export function agentReachInstall(): Promise<AgentReachInstallResult> {
  installing ??= doInstall().finally(() => {
    installing = null;
    cached = null;
  });
  return installing;
}

async function doInstall(): Promise<AgentReachInstallResult> {
  const log: string[] = [];
  const step = async (label: string, file: string, args: string[]) => {
    log.push(`$ ${label}`);
    const r = await run(file, args, INSTALL_TIMEOUT_MS);
    if (r.out.trim()) log.push(r.out.trim());
    if (!r.ok && r.err.trim()) log.push(r.err.trim());
    return r.ok;
  };
  const done = async (ok: boolean) => ({
    ok,
    log: log.join('\n').slice(-LOG_MAX),
    status: await agentReachStatus(true),
  });

  const reach = findOnPath(EXE);
  if (reach) {
    return done(await step('agent-reach update', reach, ['update']));
  }
  let uv = findOnPath(UV_EXE);
  if (!uv) {
    // uv's own installer, as the Agent Reach docs give it. It installs into ~/.local/bin.
    const ok = IS_WINDOWS
      ? await step('install uv', 'powershell.exe', [
          '-NoProfile',
          '-ExecutionPolicy',
          'ByPass',
          '-Command',
          'irm https://astral.sh/uv/install.ps1 | iex',
        ])
      : await step('install uv', '/bin/sh', [
          '-c',
          'curl -LsSf https://astral.sh/uv/install.sh | sh',
        ]);
    uv = findOnPath(UV_EXE);
    if (!ok || !uv) {
      log.push('uv could not be installed.');
      return done(false);
    }
  }
  if (!(await step('uv tool install agent-reach', uv, ['tool', 'install', '--force', ZIP]))) {
    return done(false);
  }
  const bin = findOnPath(EXE);
  if (!bin) {
    log.push('agent-reach was installed but cannot be found in ~/.local/bin.');
    return done(false);
  }
  return done(await step('agent-reach setup', bin, ['setup']));
}
