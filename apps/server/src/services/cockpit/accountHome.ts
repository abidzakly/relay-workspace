import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync, lstatSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { ACCOUNT_ID_RE, type AccountRun, type AgentKind } from '@relay/shared';
import { CockpitHostError } from './host';

/**
 * Login homes for agent accounts, on the computer where the CLIs run. Each non-default account gets its own folder
 * under `RELAY_AGENT_ACCOUNTS_DIR` (default `~/.relay/agent-accounts`), and each CLI is pointed at it:
 *  - Claude: `CLAUDE_CONFIG_DIR`, Codex: `CODEX_HOME` (both CLIs keep their login there).
 *  - Cursor, Antigravity: an isolated `HOME` (they keep their login under the home folder). The user's git and ssh
 *    setup is linked in, so the agent still works in repositories.
 * An API-key account sets the key variable the CLI reads instead of a login.
 *
 * The env for a run is carried in an AsyncLocalStorage, so every CLI runner and probe reads the account it was called
 * for without each signature growing an `env` argument.
 */

export const ACCOUNTS_DIR =
  process.env.RELAY_AGENT_ACCOUNTS_DIR?.trim() || join(homedir(), '.relay', 'agent-accounts');

/** What the user's real home lends an isolated one: git and ssh setup, never another login. */
const LINKED_FROM_HOME = ['.gitconfig', '.gitignore_global', '.ssh', '.config/git', '.npmrc'];

const store = new AsyncLocalStorage<NodeJS.ProcessEnv>();

/** The env the CLI being run now should get: its account's, else the process env. */
export function currentEnv(): NodeJS.ProcessEnv {
  return store.getStore() ?? process.env;
}

/** Runs `fn` with `env` as the env of every CLI it starts. */
export function withEnv<T>(env: NodeJS.ProcessEnv, fn: () => T): T {
  return store.run(env, fn);
}

/** The folder of one account; the id is checked so it can never leave `ACCOUNTS_DIR`. */
export function accountDir(id: string): string {
  if (!ACCOUNT_ID_RE.test(id)) throw new CockpitHostError('validation', 'invalid account id', 422);
  const dir = resolve(ACCOUNTS_DIR, id.replace(':', '__'));
  if (!dir.startsWith(resolve(ACCOUNTS_DIR) + sep)) {
    throw new CockpitHostError('validation', 'invalid account id', 422);
  }
  return dir;
}

function isolatedHome(id: string): string {
  const home = join(accountDir(id), 'home');
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const real = homedir();
  for (const rel of LINKED_FROM_HOME) {
    const from = join(real, rel);
    const to = join(home, rel);
    if (!existsSync(from)) continue;
    try {
      lstatSync(to);
      continue;
    } catch {
      /* not linked yet */
    }
    try {
      mkdirSync(join(to, '..'), { recursive: true });
      symlinkSync(from, to);
    } catch {
      /* best effort: the agent still answers without it */
    }
  }
  return home;
}

/** The env variables one account sets for its agent CLI; empty for the default login. */
export function accountVars(kind: AgentKind, run: AccountRun | undefined): Record<string, string> {
  if (!run || run.method === 'default') return {};
  if (run.method === 'apiKey') {
    if (!run.key) throw new CockpitHostError('account_no_key', 'This account has no API key.', 409);
    switch (kind) {
      case 'claude':
        return {
          CLAUDE_CONFIG_DIR: ensure(join(accountDir(run.id), 'claude')),
          ANTHROPIC_API_KEY: run.key,
        };
      case 'codex':
        return {
          CODEX_HOME: ensure(join(accountDir(run.id), 'codex')),
          OPENAI_API_KEY: run.key,
          CODEX_API_KEY: run.key,
        };
      case 'cursor':
        return { HOME: isolatedHome(run.id), CURSOR_API_KEY: run.key };
      case 'antigravity':
        return { HOME: isolatedHome(run.id), GEMINI_API_KEY: run.key };
    }
  }
  switch (kind) {
    case 'claude':
      return { CLAUDE_CONFIG_DIR: ensure(join(accountDir(run.id), 'claude')) };
    case 'codex':
      return { CODEX_HOME: ensure(join(accountDir(run.id), 'codex')) };
    case 'cursor':
    case 'antigravity':
      return { HOME: isolatedHome(run.id) };
  }
}

function ensure(dir: string): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/** The process env with one account's variables on top. */
export function accountEnv(
  kind: AgentKind,
  run: AccountRun | undefined,
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const vars = accountVars(kind, run);
  if (Object.keys(vars).length === 0) return base;
  // A key in the parent env would win over the account's login; only the account's own key stays.
  const env: NodeJS.ProcessEnv = { ...base };
  if (kind === 'claude') {
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
  }
  return { ...env, ...vars };
}

/** Deletes an account's login home (its saved login goes with it). The default login is never touched. */
export function removeAccountHome(id: string): void {
  if (id.endsWith(':default')) return;
  rmSync(accountDir(id), { recursive: true, force: true });
}
