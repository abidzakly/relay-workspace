import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  AGENT_KINDS,
  type AccountIdentity,
  type AccountLoginState,
  type AccountOp,
  type AccountRun,
  type AgentKind,
  type ProbeUsage,
} from '@relay/shared';
import type { Logger } from '../../util/logger';
import { killChild, launchSpec } from '../../util/platform';
import { loadNodePty, type NodePtyModule, type NodePtyProcess } from '../ptyBackend';
import { accountEnv, removeAccountHome, withEnv } from './accountHome';
import { claudeUsage, codexUsage } from './agentUsage';
import { ANTIGRAVITY_BIN } from './antigravityCli';
import { aiWorkDir, CLAUDE_BIN } from './claudeCli';
import { CODEX_BIN } from './codexCli';
import { CURSOR_BIN } from './cursorCli';
import { CockpitHostError } from './host';

/**
 * The host side of agent accounts: who a login home is signed in as, its plan usage, and a login started from Relay.
 * A login runs the agent's own login command in a PTY with the account's env, so the login lands in that account's
 * home only. Relay shows what the CLI prints (the sign-in URL), and passes a pasted code back to it.
 */

const ANSI = new RegExp(
  `${String.fromCharCode(27)}(?:\\[[0-9;?]*[ -/]*[@-~]|\\][^\\u0007]*\\u0007|[()][A-Z0-9])`,
  'g',
);
const LOGIN_TIMEOUT_MS = 10 * 60_000;

const BIN: Record<AgentKind, string> = {
  claude: CLAUDE_BIN,
  codex: CODEX_BIN,
  cursor: CURSOR_BIN,
  antigravity: ANTIGRAVITY_BIN,
};

const LOGIN_ARGS: Record<AgentKind, string[]> = {
  claude: ['auth', 'login', '--claudeai'],
  codex: ['login'],
  cursor: ['login'],
  antigravity: ['login', '--no-browser'],
};

function runText(
  kind: AgentKind,
  account: AccountRun,
  args: string[],
  input?: string,
  timeoutMs = 20_000,
): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    let out = '';
    try {
      const l = launchSpec(BIN[kind], args);
      const child = spawn(l.file, l.args, {
        windowsVerbatimArguments: l.windowsVerbatimArguments,
        cwd: aiWorkDir(),
        stdio: ['pipe', 'pipe', 'pipe'],
        env: accountEnv(kind, account),
      });
      const timer = setTimeout(() => killChild(child), timeoutMs);
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (d: string) => (out += d));
      child.stderr.on('data', (d: string) => (out += d));
      child.on('error', () => {
        clearTimeout(timer);
        resolve({ code: null, out });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code, out: out.replace(ANSI, '') });
      });
      child.stdin.end(input ?? '');
    } catch {
      resolve({ code: null, out });
    }
  });
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** The payload of a JWT, unverified (Codex's own `id_token`, read for the email and plan only). */
function jwtPayload(token: string): Record<string, unknown> | null {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Who an account is signed in as. Exported for the parsers' tests. */
export async function accountIdentity(
  kind: AgentKind,
  account: AccountRun,
): Promise<AccountIdentity> {
  if (account.method === 'apiKey') return { loggedIn: Boolean(account.key), plan: 'API key' };
  switch (kind) {
    case 'claude': {
      const r = await runText(kind, account, ['auth', 'status']);
      try {
        const j = JSON.parse(r.out) as Record<string, unknown>;
        if (j.loggedIn !== true) return { loggedIn: false };
        const plan = str(j.subscriptionType) ?? str(j.planTier);
        const email = str(j.email);
        return { loggedIn: true, ...(email ? { email } : {}), ...(plan ? { plan } : {}) };
      } catch {
        return { loggedIn: false };
      }
    }
    case 'codex': {
      const r = await runText(kind, account, ['login', 'status']);
      if (r.code !== 0) return { loggedIn: false };
      const env = accountEnv(kind, account);
      const home = env.CODEX_HOME?.trim() || join(homedir(), '.codex');
      const out: AccountIdentity = { loggedIn: true };
      {
        try {
          const auth = JSON.parse(readFileSync(join(home, 'auth.json'), 'utf8')) as {
            tokens?: { id_token?: unknown };
          };
          const p =
            typeof auth.tokens?.id_token === 'string' ? jwtPayload(auth.tokens.id_token) : null;
          const email = str(p?.email);
          const claim = p?.['https://api.openai.com/auth'] as Record<string, unknown> | undefined;
          const plan = str(claim?.chatgpt_plan_type);
          if (email) out.email = email;
          if (plan) out.plan = plan;
        } catch {
          /* no readable login file: just "logged in" */
        }
      }
      if (!out.plan) out.plan = /api key/i.test(r.out) ? 'API key' : 'ChatGPT';
      return out;
    }
    case 'cursor': {
      const r = await runText(kind, account, ['about']);
      if (r.code !== 0 || /not logged in/i.test(r.out)) return { loggedIn: false };
      const email = /^\s*User Email\s+(\S+@\S+)\s*$/im.exec(r.out)?.[1];
      const plan = /^\s*Subscription Tier\s+(.+?)\s*$/im.exec(r.out)?.[1];
      if (!email && !plan) return { loggedIn: false };
      return { loggedIn: true, ...(email ? { email } : {}), ...(plan ? { plan } : {}) };
    }
    case 'antigravity': {
      const r = await runText(kind, account, ['login', '--status']);
      if (r.code !== 0) return { loggedIn: false };
      const email = /Signed in as\s+(\S+@\S+?)[\s.(]/i.exec(r.out)?.[1];
      return { loggedIn: true, ...(email ? { email } : {}) };
    }
  }
}

/** Plan usage of one account: Claude and Codex have a readable source, the others do not. */
export async function accountUsage(kind: AgentKind, account: AccountRun): Promise<ProbeUsage> {
  if (account.method === 'apiKey') return { state: 'unavailable', reason: 'api_key', windows: [] };
  const env = accountEnv(kind, account);
  if (kind === 'claude') return withEnv(env, () => claudeUsage());
  if (kind === 'codex') return withEnv(env, () => codexUsage());
  return { state: 'unavailable', reason: 'no_source', windows: [] };
}

// ───────────────────────────── login ─────────────────────────────

interface Login extends AccountLoginState {
  kind: AgentKind;
  account: AccountRun;
  write: ((s: string) => void) | null;
  stop: (() => void) | null;
}

const logins = new Map<string, Login>();

function publicLogin(l: Login): AccountLoginState {
  return {
    id: l.id,
    accountId: l.accountId,
    output: l.output,
    url: l.url,
    wantsCode: l.wantsCode,
    done: l.done,
    ok: l.ok,
    ...(l.identity ? { identity: l.identity } : {}),
  };
}

const URL_RE = /(https:\/\/[^\s"'<>]+)/g;

export class AccountOps {
  private pty: NodePtyModule | null | undefined;

  constructor(private readonly log: Logger) {}

  private nodePty(): NodePtyModule | null {
    if (this.pty === undefined) this.pty = loadNodePty(this.log);
    return this.pty;
  }

  async run(op: AccountOp): Promise<unknown> {
    switch (op.op) {
      case 'kinds':
        return { kinds: AGENT_KINDS };
      case 'identity':
        return accountIdentity(op.kind, op.account);
      case 'usage':
        return accountUsage(op.kind, op.account);
      case 'loginStart':
        return this.loginStart(op.kind, op.account);
      case 'loginState': {
        const l = logins.get(op.id);
        if (!l) throw new CockpitHostError('not_found', 'Unknown login.', 404);
        return publicLogin(l);
      }
      case 'loginInput': {
        const l = logins.get(op.id);
        if (!l?.write || l.done)
          throw new CockpitHostError('not_found', 'The login has ended.', 404);
        l.write(`${op.text.replace(/[\r\n]+/g, '')}\r`);
        l.wantsCode = false;
        return publicLogin(l);
      }
      case 'loginCancel':
        logins.get(op.id)?.stop?.();
        return { ok: true };
      case 'remove':
        if (op.account.method === 'login') {
          // Sign the CLI out first so a server-side token is revoked where the CLI supports it.
          if (op.kind === 'claude') await runText(op.kind, op.account, ['auth', 'logout']);
          if (op.kind === 'antigravity') await runText(op.kind, op.account, ['logout']);
        }
        removeAccountHome(op.account.id);
        return { ok: true };
    }
  }

  private async loginStart(kind: AgentKind, account: AccountRun): Promise<AccountLoginState> {
    for (const l of logins.values()) {
      if (l.accountId === account.id && !l.done) return publicLogin(l);
    }
    const env = accountEnv(kind, account);
    const id = randomUUID();
    const state: Login = {
      id,
      accountId: account.id,
      kind,
      account,
      output: '',
      url: null,
      wantsCode: false,
      done: false,
      ok: false,
      write: null,
      stop: null,
    };
    logins.set(id, state);

    // A Codex API-key account logs in with the key on stdin: no browser, no PTY.
    if (kind === 'codex' && account.method === 'apiKey') {
      const r = await runText(kind, account, ['login', '--with-api-key'], `${account.key ?? ''}\n`);
      state.output = r.out.slice(-4000);
      return this.finish(state);
    }
    if (account.method === 'apiKey') return this.finish(state);

    const append = (d: string) => {
      const text = d.replace(ANSI, '').replace(/\r(?!\n)/g, '\n');
      state.output = `${state.output}${text}`.slice(-8000);
      const urls = state.output.match(URL_RE);
      if (urls) state.url = urls.find((u) => /oauth|auth|login|signin|device/i.test(u)) ?? urls[0]!;
      if (/paste (the )?(authorization )?code|enter (the )?code|code here/i.test(text))
        state.wantsCode = true;
    };
    const vars: Record<string, string> = {};
    for (const [k, v] of Object.entries(env)) if (typeof v === 'string') vars[k] = v;
    vars.NO_OPEN_BROWSER = '1';
    vars.BROWSER = 'echo';
    const l = launchSpec(BIN[kind], LOGIN_ARGS[kind]);
    const pty = this.nodePty();
    const timer: { id?: NodeJS.Timeout } = {};
    const onExit = () => {
      if (timer.id) clearTimeout(timer.id);
      state.write = null;
      state.stop = null;
      void this.finish(state);
    };
    if (pty) {
      let proc: NodePtyProcess;
      try {
        proc = pty.spawn(l.file, l.args, {
          name: 'xterm-256color',
          // Wide enough that a long sign-in URL is never wrapped across lines.
          cols: 1000,
          rows: 30,
          cwd: aiWorkDir(),
          env: vars,
        });
      } catch (e) {
        state.output = (e as Error).message;
        return this.finish(state);
      }
      proc.onData(append);
      proc.onExit(() => onExit());
      state.write = (s) => proc.write(s);
      state.stop = () => proc.kill('SIGTERM');
    } else {
      const child = spawn(l.file, l.args, {
        windowsVerbatimArguments: l.windowsVerbatimArguments,
        cwd: aiWorkDir(),
        stdio: ['pipe', 'pipe', 'pipe'],
        env: vars,
      });
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', append);
      child.stderr.on('data', append);
      child.on('close', () => onExit());
      child.on('error', (e) => append(`\n${e.message}`));
      state.write = (s) => child.stdin.write(s.replace(/\r$/, '\n'));
      state.stop = () => killChild(child);
    }
    timer.id = setTimeout(() => state.stop?.(), LOGIN_TIMEOUT_MS);
    return publicLogin(state);
  }

  private async finish(state: Login): Promise<AccountLoginState> {
    try {
      state.identity = await accountIdentity(state.kind, state.account);
    } catch {
      state.identity = { loggedIn: false };
    }
    // The login home decides, not the exit code: some CLIs exit 0 on a cancelled login, others non-zero after one.
    state.ok = state.identity.loggedIn;
    state.done = true;
    // Forget finished logins after a while; the web app has read the outcome by then.
    setTimeout(() => logins.delete(state.id), 10 * 60_000).unref();
    return publicLogin(state);
  }
}
