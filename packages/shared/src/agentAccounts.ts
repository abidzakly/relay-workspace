import { z } from 'zod';
import { AGENT_KINDS, AgentKindSchema, type AgentKind } from './ai';
import type { ProbeUsage, UsageWindow } from './aiUsage';

/**
 * Several logins (subscriptions) per coding agent. Each account is one "pass": its own login home on the computer
 * where the agent CLIs run (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, or an isolated `HOME` for Cursor and Antigravity), or
 * an API key the CLI takes. `<kind>:default` is the login the CLI already had before accounts existed: it uses the
 * user's own home and is always there.
 *
 * When the account answering hits its plan limit, Relay hands the baton to the next ready account of the same agent
 * (`autoSwitch: 'auto'`), and only when every account of that agent is spent, to the next agent in the chain.
 */

export const ACCOUNT_METHODS = ['default', 'login', 'apiKey'] as const;
export type AccountMethod = (typeof ACCOUNT_METHODS)[number];

export const ACCOUNT_ID_RE = /^[a-z]+:[a-z0-9][a-z0-9-]{0,40}$/;
export const AccountIdSchema = z.string().regex(ACCOUNT_ID_RE);

/** Ink hues a pass can wear; mapped to the theme's category colours in the web app. */
export const ACCOUNT_HUES = ['river', 'plum', 'rosewood', 'olive', 'sea', 'stone'] as const;
export const AccountHueSchema = z.enum(ACCOUNT_HUES);
export type AccountHue = z.infer<typeof AccountHueSchema>;

export const AgentAccountSchema = z.object({
  id: AccountIdSchema,
  kind: AgentKindSchema,
  label: z.string().trim().min(1).max(40),
  hue: AccountHueSchema,
  method: z.enum(ACCOUNT_METHODS),
  /** Who is signed in, read from the CLI after a login. */
  email: z.string().max(200).optional(),
  /** Plan name as the CLI reports it, e.g. "max", "plus", "Team". */
  plan: z.string().max(60).optional(),
  /** Taken out of rotation without deleting it. */
  disabled: z.boolean().optional(),
  addedAt: z.number().int().nonnegative(),
});
export type AgentAccount = z.infer<typeof AgentAccountSchema>;

/** How an agent reacts when the account answering hits its limit. */
export const AUTO_SWITCH_MODES = ['auto', 'ask', 'off'] as const;
export const AutoSwitchSchema = z.enum(AUTO_SWITCH_MODES);
export type AutoSwitch = z.infer<typeof AutoSwitchSchema>;

export const AgentAccountPolicySchema = z.object({
  /** The account holding the baton: asked first. */
  active: AccountIdSchema.optional(),
  /** Accounts in try-order. Ids not listed follow in the order they were added. */
  order: z.array(AccountIdSchema).default([]),
  autoSwitch: AutoSwitchSchema.default('auto'),
  /** Once the first account in `order` recovers, the baton goes back to it. */
  returnToFirst: z.boolean().default(true),
});
export type AgentAccountPolicy = z.infer<typeof AgentAccountPolicySchema>;

export const AgentAccountsStateSchema = z.object({
  accounts: z.array(AgentAccountSchema).default([]),
  policies: z.partialRecord(AgentKindSchema, AgentAccountPolicySchema).default({}),
});
export type AgentAccountsState = z.infer<typeof AgentAccountsStateSchema>;

/** Where a reset time came from, shown next to the countdown. */
export const LIMIT_SOURCES = ['usage', 'message', 'estimate'] as const;
export type LimitSource = (typeof LIMIT_SOURCES)[number];

/** What Relay knows about one account at run time. Survives a restart. */
export interface AccountRuntime {
  state: 'ready' | 'limited' | 'signed_out' | 'error';
  /** Epoch ms when the limit lifts; set with `state: 'limited'`. */
  limitedUntil?: number;
  limitSource?: LimitSource;
  /** Epoch ms of the next re-check when the reset time is unknown. */
  recheckAt?: number;
  lastError?: string;
  lastUsedAt?: number;
  /** Epoch ms the limit was hit. */
  limitedAt?: number;
}

/** One account as `GET /api/ai/accounts` returns it. */
export interface AgentAccountView extends AgentAccount {
  runtime: AccountRuntime;
  /** Holds the baton for its agent. */
  active: boolean;
  /** Has an API key saved (never the key itself). */
  hasKey: boolean;
}

export interface AgentAccountsView {
  accounts: AgentAccountView[];
  policies: Record<AgentKind, AgentAccountPolicy>;
  /** Agents whose login can be kept apart per account on this computer. */
  loginKinds: AgentKind[];
}

/** Plan usage per account, for the dials, countdowns and the recovery timeline. */
export interface AccountUsage {
  id: string;
  probe: ProbeUsage;
  /** Epoch ms until which the account is limited, from whichever source knows best. */
  limitedUntil: number | null;
  source: LimitSource | null;
  probedAt: number;
}

export interface AccountUsageResponse {
  accounts: AccountUsage[];
  fetchedAt: number;
}

/** Why the baton moved. */
export const SWITCH_REASONS = ['limit', 'manual', 'signed_out', 'recovered'] as const;
export type SwitchReason = (typeof SWITCH_REASONS)[number];

export const AccountSwitchEventSchema = z.object({
  kind: AgentKindSchema,
  from: z.string().max(64).nullable(),
  /** Null: no account of this agent is left (the next agent answers). */
  to: z.string().max(64).nullable(),
  reason: z.enum(SWITCH_REASONS),
  /** Epoch ms the account that stopped is usable again. */
  resetsAt: z.number().int().nonnegative().optional(),
  scope: z.enum(['oneshot', 'session', 'settings']),
  sessionId: z.string().max(64).optional(),
  /** Set when the next agent took over. */
  toKind: AgentKindSchema.optional(),
});
export type AccountSwitchEvent = z.infer<typeof AccountSwitchEventSchema>;

/** An account to run a CLI as, sent to the host (which owns the login homes). */
export const AccountRunSchema = z.object({
  id: AccountIdSchema,
  method: z.enum(ACCOUNT_METHODS),
  /** For `apiKey` accounts only. */
  key: z.string().min(1).max(500).optional(),
});
export type AccountRun = z.infer<typeof AccountRunSchema>;

export const isAgentKind = (v: string): v is AgentKind =>
  (AGENT_KINDS as readonly string[]).includes(v);

export const defaultAccountId = (kind: AgentKind): string => `${kind}:default`;

/** The pass every agent starts with: the login its CLI already had. */
export function defaultAccount(kind: AgentKind): AgentAccount {
  return {
    id: defaultAccountId(kind),
    kind,
    label: 'Main',
    hue: 'stone',
    method: 'default',
    addedAt: 0,
  };
}

/** Accounts of an agent in try-order: the policy's order, then the rest by when they were added. */
export function orderAccounts(
  accounts: readonly AgentAccount[],
  policy: Pick<AgentAccountPolicy, 'order'> | undefined,
): AgentAccount[] {
  const order = policy?.order ?? [];
  const rank = (a: AgentAccount) => {
    const i = order.indexOf(a.id);
    return i === -1 ? order.length : i;
  };
  return [...accounts].sort((a, b) => rank(a) - rank(b) || a.addedAt - b.addedAt);
}

export const accountKinds: readonly AgentKind[] = AGENT_KINDS;

/** When a spent account is usable again: the latest reset among its spent (≥ 100%) windows; null when none is spent. */
export function windowsResetAt(windows: readonly UsageWindow[]): number | null {
  const times = windows
    .filter((w) => w.usedPct >= 100 && w.resetsAt)
    .map((w) => Date.parse(w.resetsAt!))
    .filter(Number.isFinite);
  return times.length > 0 ? Math.max(...times) : null;
}

/** Who a login home is signed in as, read from the agent CLI on the host. */
export interface AccountIdentity {
  loggedIn: boolean;
  email?: string;
  plan?: string;
}

/** An account login running on the host, polled by the web app. */
export interface AccountLoginState {
  id: string;
  accountId: string;
  /** The last few KB the CLI printed, ANSI stripped. */
  output: string;
  /** A sign-in page the CLI printed, once it did. */
  url: string | null;
  /** The CLI asks for a code pasted back (Antigravity, Claude's manual flow). */
  wantsCode: boolean;
  done: boolean;
  ok: boolean;
  identity?: AccountIdentity;
}

/** What the server asks the host to do with a login home. */
export const AccountOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('identity'), kind: AgentKindSchema, account: AccountRunSchema }),
  z.object({ op: z.literal('usage'), kind: AgentKindSchema, account: AccountRunSchema }),
  z.object({ op: z.literal('loginStart'), kind: AgentKindSchema, account: AccountRunSchema }),
  z.object({ op: z.literal('loginState'), id: z.string().uuid() }),
  z.object({ op: z.literal('loginInput'), id: z.string().uuid(), text: z.string().max(4000) }),
  z.object({ op: z.literal('loginCancel'), id: z.string().uuid() }),
  z.object({ op: z.literal('remove'), kind: AgentKindSchema, account: AccountRunSchema }),
  z.object({ op: z.literal('kinds') }),
]);
export type AccountOp = z.infer<typeof AccountOpSchema>;
