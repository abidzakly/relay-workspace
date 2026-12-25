import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  usageWindowIdFor,
  type HostAgentUsage,
  type ProbeUsage,
  type UsageWindow,
  type UsageWindowId,
} from '@relay/shared';
import { currentEnv } from './accountHome';

/**
 * How much of each agent login's plan limit is left, read on the computer where the logins live.
 *
 * Claude: Claude Code's own usage endpoint (`/api/oauth/usage`, what its `/usage` shows), called with the OAuth token
 * Claude Code saved (macOS Keychain `Claude Code-credentials`, else `~/.claude/.credentials.json`). The token is read
 * for the call only: never logged, cached or returned. An expired token is left alone (renewing it here would rotate
 * Claude Code's refresh token and sign it out); Claude Code renews it on its next run.
 *
 * Codex: the `rate_limits` Codex writes into its session logs (`$CODEX_HOME/sessions/**`), so the numbers are as fresh
 * as the last Codex run. No other engine offers a readable source.
 *
 * The Claude endpoint is undocumented and rate-limited: cached for 5 minutes, and a failure keeps the last good answer.
 */

const CACHE_MS = 5 * 60_000;
const CLAUDE_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const KEYCHAIN_SERVICE = 'Claude Code-credentials';

let cached: { at: number; value: HostAgentUsage } | undefined;
let inflight: Promise<HostAgentUsage> | undefined;
/** The last good answer per Claude config folder ('' = the default login). */
const lastGood = new Map<string, ProbeUsage>();

type Json = Record<string, unknown>;
const rec = (v: unknown): Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {};
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const pct = (v: number) => Math.min(100, Math.max(0, v));

const none = (
  reason: ProbeUsage['reason'],
  state: ProbeUsage['state'] = 'unavailable',
): ProbeUsage => ({
  state,
  reason,
  windows: [],
});

// ───────────────────────────── Claude ─────────────────────────────

interface ClaudeLogin {
  token: string;
  expiresAt: number | null;
  plan: string | null;
}

/**
 * Claude Code names its Keychain item after the config folder when `CLAUDE_CONFIG_DIR` is set (`…-credentials-<hash>`,
 * the first 8 hex of the folder's SHA-256), so each account's login is its own item.
 */
function keychainService(): string {
  const dir = currentEnv().CLAUDE_CONFIG_DIR?.trim();
  if (!dir) return KEYCHAIN_SERVICE;
  return `${KEYCHAIN_SERVICE}-${createHash('sha256').update(dir).digest('hex').slice(0, 8)}`;
}

function keychainSecret(): Promise<string | null> {
  if (process.platform !== 'darwin') return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(
      'security',
      ['find-generic-password', '-s', keychainService(), '-w'],
      { timeout: 10_000, maxBuffer: 64 * 1024 },
      (err, stdout) => resolve(err ? null : stdout.trim() || null),
    );
  });
}

function credentialsFile(): string | null {
  const dir = currentEnv().CLAUDE_CONFIG_DIR?.trim() || join(homedir(), '.claude');
  try {
    return readFileSync(join(dir, '.credentials.json'), 'utf8');
  } catch {
    return null;
  }
}

/** `{claudeAiOauth: {accessToken, expiresAt, subscriptionType}}`, as Claude Code saves it. Exported for tests. */
export function parseClaudeCredentials(raw: string): ClaudeLogin | null {
  try {
    const o = rec(rec(JSON.parse(raw)).claudeAiOauth);
    if (typeof o.accessToken !== 'string' || !o.accessToken) return null;
    return {
      token: o.accessToken,
      expiresAt: num(o.expiresAt),
      plan:
        typeof o.subscriptionType === 'string' && o.subscriptionType ? o.subscriptionType : null,
    };
  } catch {
    return null;
  }
}

const CLAUDE_WINDOWS: [string, UsageWindowId][] = [
  ['five_hour', '5h'],
  ['seven_day', 'weekly'],
  ['seven_day_opus', 'weekly_opus'],
  ['seven_day_sonnet', 'weekly_sonnet'],
];

/** The endpoint's `{five_hour: {utilization, resets_at}, seven_day: …}`; null windows are skipped. Exported for tests. */
export function parseClaudeUsage(body: unknown): UsageWindow[] {
  const j = rec(body);
  const out: UsageWindow[] = [];
  for (const [key, id] of CLAUDE_WINDOWS) {
    const w = rec(j[key]);
    const used = num(w.utilization);
    if (used === null) continue;
    const reset = typeof w.resets_at === 'string' ? Date.parse(w.resets_at) : NaN;
    out.push({
      id,
      usedPct: pct(used),
      resetsAt: Number.isFinite(reset) ? new Date(reset).toISOString() : null,
    });
  }
  return out;
}

export async function claudeUsage(): Promise<ProbeUsage> {
  const slot = currentEnv().CLAUDE_CONFIG_DIR?.trim() ?? '';
  const lastGoodClaude = lastGood.get(slot);
  const login = parseClaudeCredentials((await keychainSecret()) ?? credentialsFile() ?? '');
  if (!login) return none('signed_out');
  if (login.expiresAt !== null && login.expiresAt <= Date.now()) {
    return lastGoodClaude ?? { ...none('expired'), ...(login.plan ? { plan: login.plan } : {}) };
  }
  try {
    const res = await fetch(CLAUDE_USAGE_URL, {
      headers: {
        Authorization: `Bearer ${login.token}`,
        'anthropic-beta': 'oauth-2025-04-20',
        Accept: 'application/json',
        'User-Agent': 'relay',
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401) return none('expired');
    if (!res.ok) return lastGoodClaude ?? none('failed', 'error');
    const windows = parseClaudeUsage(await res.json());
    if (windows.length === 0) return lastGoodClaude ?? none('failed', 'error');
    const good: ProbeUsage = {
      state: 'ok',
      windows,
      asOf: new Date().toISOString(),
      ...(login.plan ? { plan: login.plan } : {}),
    };
    lastGood.set(slot, good);
    return good;
  } catch {
    return lastGoodClaude ?? none('failed', 'error');
  }
}

// ───────────────────────────── Codex ─────────────────────────────

const codexHome = () => currentEnv().CODEX_HOME?.trim() || join(homedir(), '.codex');

const childDirs = (dir: string): string[] => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d+$/.test(d.name))
      .map((d) => d.name)
      .sort()
      .reverse();
  } catch {
    return [];
  }
};

/** The newest session logs, newest first: walks `sessions/YYYY/MM/DD` from the latest day. */
function newestCodexLogs(limit = 5): string[] {
  const root = join(codexHome(), 'sessions');
  const out: { path: string; mtime: number }[] = [];
  for (const y of childDirs(root)) {
    for (const m of childDirs(join(root, y))) {
      for (const d of childDirs(join(root, y, m))) {
        const dir = join(root, y, m, d);
        let names: string[];
        try {
          names = readdirSync(dir).filter((n) => n.startsWith('rollout-') && n.endsWith('.jsonl'));
        } catch {
          continue;
        }
        for (const n of names) {
          try {
            out.push({ path: join(dir, n), mtime: statSync(join(dir, n)).mtimeMs });
          } catch {
            /* vanished */
          }
        }
        if (out.length >= limit) {
          return out.sort((a, b) => b.mtime - a.mtime).map((f) => f.path);
        }
      }
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime).map((f) => f.path);
}

/** The last 512 KB of a file: the latest `token_count` is near the end. */
export function tail(path: string, bytes = 512 * 1024): string {
  const fd = openSync(path, 'r');
  try {
    const size = statSync(path).size;
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    return buf.toString('utf8');
  } finally {
    closeSync(fd);
  }
}

/**
 * The last `token_count` event with `rate_limits` in a Codex session log. Windows (`primary`, `secondary`) carry
 * `used_percent`, `window_minutes` and `resets_at` (epoch seconds; older Codex wrote `resets_in_seconds`, relative to
 * the event). Windows that have reset since are dropped: their usage is no longer known. Exported for tests.
 */
export function parseCodexRateLimits(text: string, now = Date.now()): ProbeUsage | null {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.includes('"token_count"') || !line.includes('"rate_limits"')) continue;
    let ev: Json;
    try {
      ev = rec(JSON.parse(line));
    } catch {
      continue;
    }
    const limits = rec(rec(ev.payload).rate_limits);
    if (Object.keys(limits).length === 0) continue;
    const at = typeof ev.timestamp === 'string' ? Date.parse(ev.timestamp) : NaN;
    const windows: UsageWindow[] = [];
    let seen = 0;
    for (const key of ['primary', 'secondary']) {
      const w = rec(limits[key]);
      const used = num(w.used_percent);
      const minutes = num(w.window_minutes);
      if (used === null || minutes === null) continue;
      seen++;
      const resetsAtS = num(w.resets_at);
      const inS = num(w.resets_in_seconds);
      const reset =
        resetsAtS !== null
          ? resetsAtS * 1000
          : inS !== null && Number.isFinite(at)
            ? at + inS * 1000
            : null;
      if (reset !== null && reset <= now) continue;
      windows.push({
        id: usageWindowIdFor(minutes),
        usedPct: pct(used),
        resetsAt: reset !== null ? new Date(reset).toISOString() : null,
      });
    }
    if (seen === 0) continue;
    const plan = typeof limits.plan_type === 'string' && limits.plan_type ? limits.plan_type : null;
    return {
      ...(windows.length > 0
        ? { state: 'ok' as const }
        : { state: 'unavailable' as const, reason: 'reset' as const }),
      windows,
      ...(plan ? { plan } : {}),
      ...(Number.isFinite(at) ? { asOf: new Date(at).toISOString() } : {}),
    };
  }
  return null;
}

export function codexUsage(): ProbeUsage {
  for (const path of newestCodexLogs()) {
    try {
      const u = parseCodexRateLimits(tail(path));
      if (u) return u;
    } catch {
      /* unreadable: try the next one */
    }
  }
  return none('no_sessions');
}

// ───────────────────────────── cache ─────────────────────────────

async function read(): Promise<HostAgentUsage> {
  const claude = await claudeUsage();
  return { claude, codex: codexUsage() };
}

export function hostAgentUsage(refresh = false): Promise<HostAgentUsage> {
  // A manual refresh still waits 30 s between reads: the Claude endpoint is rate-limited.
  const age = cached ? Date.now() - cached.at : Infinity;
  if (cached && age < (refresh ? 30_000 : CACHE_MS)) return Promise.resolve(cached.value);
  inflight ??= read()
    .then((value) => {
      cached = { at: Date.now(), value };
      return value;
    })
    .finally(() => {
      inflight = undefined;
    });
  return inflight;
}
