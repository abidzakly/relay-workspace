import { randomBytes } from 'node:crypto';
import {
  AGENT_KINDS,
  AGENT_LABELS,
  type SessionAccountPlan,
  type SessionLadderStep,
  AgentAccountPolicySchema,
  AgentAccountsStateSchema,
  defaultAccount,
  defaultAccountId,
  orderAccounts,
  windowsResetAt,
  type AccountHue,
  type AccountIdentity,
  type AccountLoginState,
  type AccountMethod,
  type AccountRun,
  type AccountRuntime,
  type AccountSwitchEvent,
  type AccountUsage,
  type AccountUsageResponse,
  type AgentAccount,
  type AgentAccountPolicy,
  type AgentAccountsState,
  type AgentAccountsView,
  type AgentAccountView,
  type AgentKind,
  type AutoSwitch,
  type LimitSource,
  type ProbeUsage,
} from '@relay/shared';
import type { ConfigStore } from '../../../config/store';
import type { EventBus } from '../../../sync/eventBus';
import type { Logger } from '../../../util/logger';
import type { CockpitHost } from '../../cockpit/host';

/**
 * Agent accounts (passes): several logins per agent, the baton (which one answers), and what each one's limit is
 * doing. Stored without a migration: the accounts and policies in `state.agentAccounts`, each account's run-time state
 * (limited until when) in `state.agentAccountRuntime` so a restart keeps it, and API keys encrypted in
 * `secret.agentAccount.<id>.key`. The login homes themselves live on the host (`accountHome.ts`).
 */

const STATE = 'agentAccounts';
const RUNTIME = 'agentAccountRuntime';
const keySecret = (id: string) => `agentAccount.${id}.key`;

/** Re-checks of a limit whose reset time nobody said: 15 min, then 30, then hourly. */
const RECHECK_STEPS_MS = [15 * 60_000, 30 * 60_000, 60 * 60_000];
const USAGE_CACHE_MS = 60_000;

export interface AccountCandidate {
  account: AgentAccount;
  run: AccountRun;
}

export interface AgentAccountServiceDeps {
  store: ConfigStore;
  host: () => CockpitHost | null;
  bus?: EventBus | undefined;
  log: Logger;
  now?: () => number;
}

export class AgentAccountService {
  private usageCache: { at: number; value: AccountUsageResponse } | null = null;
  private usageInflight: Promise<AccountUsageResponse> | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly d: AgentAccountServiceDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  /** Starts the 10-second tick that lifts limits whose reset passed and hands the baton back. */
  start(): void {
    this.timer ??= setInterval(() => this.tick(), 10_000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // ───────────────────────────── stored state ─────────────────────────────

  private read(): AgentAccountsState {
    const raw = this.d.store.getState<unknown>(STATE);
    const parsed = AgentAccountsStateSchema.safeParse(raw ?? {});
    const st: AgentAccountsState = parsed.success ? parsed.data : { accounts: [], policies: {} };
    // Every agent keeps its default login as a pass.
    for (const kind of AGENT_KINDS) {
      if (!st.accounts.some((a) => a.id === defaultAccountId(kind))) {
        st.accounts.push(defaultAccount(kind));
      }
    }
    return st;
  }

  private write(st: AgentAccountsState): void {
    this.d.store.setState(STATE, {
      accounts: st.accounts,
      policies: st.policies,
    });
    this.usageCache = null;
    this.d.bus?.emit({ type: 'ai.accounts.changed' });
  }

  private runtimes(): Record<string, AccountRuntime> {
    return this.d.store.getState<Record<string, AccountRuntime>>(RUNTIME) ?? {};
  }

  private writeRuntime(id: string, rt: AccountRuntime | null): void {
    const all = this.runtimes();
    if (rt) all[id] = rt;
    else delete all[id];
    this.d.store.setState(RUNTIME, all);
  }

  /** An account's run-time state, with a limit whose reset passed already lifted. */
  runtime(id: string): AccountRuntime {
    const rt = this.runtimes()[id] ?? { state: 'ready' };
    if (rt.state === 'limited' && rt.limitedUntil !== undefined && rt.limitedUntil <= this.now()) {
      return { ...rt, state: 'ready' };
    }
    return rt;
  }

  policy(kind: AgentKind, st = this.read()): AgentAccountPolicy {
    return AgentAccountPolicySchema.parse(st.policies[kind] ?? {});
  }

  /** The account holding the baton: the policy's, else the first in order that is not switched off. */
  activeId(kind: AgentKind, st = this.read()): string {
    const p = this.policy(kind, st);
    const mine = st.accounts.filter((a) => a.kind === kind && !a.disabled);
    if (p.active && mine.some((a) => a.id === p.active)) return p.active;
    return orderAccounts(mine, p)[0]?.id ?? defaultAccountId(kind);
  }

  view(): AgentAccountsView {
    const st = this.read();
    const policies = {} as Record<AgentKind, AgentAccountPolicy>;
    const actives = new Set<string>();
    for (const kind of AGENT_KINDS) {
      policies[kind] = this.policy(kind, st);
      actives.add(this.activeId(kind, st));
    }
    const accounts: AgentAccountView[] = [];
    for (const kind of AGENT_KINDS) {
      const mine = orderAccounts(
        st.accounts.filter((a) => a.kind === kind),
        policies[kind],
      );
      for (const a of mine) {
        accounts.push({
          ...a,
          runtime: this.runtime(a.id),
          active: actives.has(a.id),
          hasKey: a.method === 'apiKey' && !!this.d.store.getSecret(keySecret(a.id)),
        });
      }
    }
    return { accounts, policies, loginKinds: [...AGENT_KINDS] };
  }

  get(id: string): AgentAccount | undefined {
    return this.read().accounts.find((a) => a.id === id);
  }

  /** What the host needs to run a CLI as this account (with its key for an API-key account). */
  runOf(a: AgentAccount): AccountRun {
    const key = a.method === 'apiKey' ? this.d.store.getSecret(keySecret(a.id)) : undefined;
    return { id: a.id, method: a.method, ...(key ? { key } : {}) };
  }

  // ───────────────────────────── edits ─────────────────────────────

  add(input: {
    kind: AgentKind;
    label: string;
    hue: AccountHue;
    method: Exclude<AccountMethod, 'default'>;
    key?: string | undefined;
  }): AgentAccount {
    const st = this.read();
    const slug =
      input.label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 24) || 'pass';
    let id = `${input.kind}:${slug}`;
    while (st.accounts.some((a) => a.id === id)) {
      id = `${input.kind}:${slug}-${randomBytes(2).toString('hex')}`;
    }
    const account: AgentAccount = {
      id,
      kind: input.kind,
      label: input.label.trim(),
      hue: input.hue,
      method: input.method,
      addedAt: this.now(),
    };
    st.accounts.push(account);
    const p = this.policy(input.kind, st);
    st.policies[input.kind] = {
      ...p,
      order: [
        ...orderAccounts(
          st.accounts.filter((a) => a.kind === input.kind),
          p,
        ).map((a) => a.id),
      ],
    };
    if (input.key) this.d.store.setSecret(keySecret(id), input.key);
    // A new login starts signed out until its login finishes; a key account is ready at once.
    this.writeRuntime(id, { state: input.method === 'login' ? 'signed_out' : 'ready' });
    this.write(st);
    return account;
  }

  update(
    id: string,
    patch: { label?: string; hue?: AccountHue; disabled?: boolean },
  ): AgentAccount {
    const st = this.read();
    const a = st.accounts.find((x) => x.id === id);
    if (!a) throw new AccountError(404, 'not_found', 'Unknown account.');
    if (patch.label !== undefined) a.label = patch.label.trim();
    if (patch.hue !== undefined) a.hue = patch.hue;
    if (patch.disabled !== undefined) {
      if (patch.disabled) a.disabled = true;
      else delete a.disabled;
    }
    this.write(st);
    return a;
  }

  async remove(id: string): Promise<void> {
    const st = this.read();
    const a = st.accounts.find((x) => x.id === id);
    if (!a) return;
    if (a.method === 'default') {
      throw new AccountError(
        409,
        'default_account',
        'The main login stays; sign out with the CLI itself.',
      );
    }
    const host = this.d.host();
    if (host?.accounts) {
      await host
        .accounts({ op: 'remove', kind: a.kind, account: this.runOf(a) })
        .catch((e: unknown) => {
          this.d.log.warn({ id, err: (e as Error).message }, 'account home removal failed');
        });
    }
    this.d.store.setSecret(keySecret(id), null);
    st.accounts = st.accounts.filter((x) => x.id !== id);
    const p = st.policies[a.kind];
    if (p) {
      p.order = p.order.filter((x) => x !== id);
      if (p.active === id) delete p.active;
    }
    this.writeRuntime(id, null);
    this.write(st);
  }

  setKey(id: string, key: string | null): void {
    const a = this.get(id);
    if (!a || a.method !== 'apiKey')
      throw new AccountError(404, 'not_found', 'Unknown API-key account.');
    this.d.store.setSecret(keySecret(id), key);
    this.writeRuntime(id, { state: key ? 'ready' : 'signed_out' });
    this.write(this.read());
  }

  reorder(kind: AgentKind, ids: readonly string[]): void {
    const st = this.read();
    const mine = new Set(st.accounts.filter((a) => a.kind === kind).map((a) => a.id));
    const p = this.policy(kind, st);
    st.policies[kind] = { ...p, order: ids.filter((id) => mine.has(id)) };
    this.write(st);
  }

  setPolicy(
    kind: AgentKind,
    patch: { autoSwitch?: AutoSwitch; returnToFirst?: boolean },
  ): AgentAccountPolicy {
    const st = this.read();
    const p = { ...this.policy(kind, st), ...patch };
    st.policies[kind] = p;
    this.write(st);
    return p;
  }

  /** Hands the baton to an account by hand (or after a limit / recovery). */
  activate(
    id: string,
    reason: AccountSwitchEvent['reason'] = 'manual',
    extra: Partial<AccountSwitchEvent> = {},
  ): void {
    const st = this.read();
    const a = st.accounts.find((x) => x.id === id);
    if (!a) throw new AccountError(404, 'not_found', 'Unknown account.');
    const from = this.activeId(a.kind, st);
    st.policies[a.kind] = { ...this.policy(a.kind, st), active: id };
    this.write(st);
    if (from !== id) {
      this.emitSwitch({ kind: a.kind, from, to: id, reason, scope: 'settings', ...extra });
    }
  }

  emitSwitch(e: AccountSwitchEvent): void {
    this.d.bus?.emit({ type: 'ai.account.switched', at: this.now(), ...e });
  }

  emitAsk(kind: AgentKind, from: string, resetsAt?: number, sessionId?: string): void {
    this.d.bus?.emit({
      type: 'ai.account.ask',
      at: this.now(),
      kind,
      from,
      ...(resetsAt ? { resetsAt } : {}),
      ...(sessionId ? { sessionId } : {}),
    });
  }

  // ───────────────────────────── the baton at run time ─────────────────────────────

  /**
   * The accounts to try for an agent, in order: the one holding the baton (or the pinned one), then the others in the
   * policy's order. Switched-off and spent ones are left out; with `autoSwitch` other than `auto`, only the first.
   */
  candidates(kind: AgentKind, pinnedId?: string): AccountCandidate[] {
    const st = this.read();
    const p = this.policy(kind, st);
    const mine = orderAccounts(
      st.accounts.filter((a) => a.kind === kind && !a.disabled),
      p,
    );
    const first =
      pinnedId && mine.some((a) => a.id === pinnedId) ? pinnedId : this.activeId(kind, st);
    const ordered = [...mine.filter((a) => a.id === first), ...mine.filter((a) => a.id !== first)];
    const usable = ordered.filter((a) => {
      const rt = this.runtime(a.id);
      return rt.state === 'ready' || rt.state === 'error';
    });
    // A pinned account is asked even when it looks spent: the user chose it on purpose.
    if (pinnedId && !usable.some((a) => a.id === pinnedId)) {
      const pinned = mine.find((a) => a.id === pinnedId);
      if (pinned) usable.unshift(pinned);
    }
    const list = p.autoSwitch === 'auto' ? usable : usable.slice(0, 1);
    return list.map((account) => ({ account, run: this.runOf(account) }));
  }

  /** Every account of the agent is spent (or switched off): the next agent should answer. */
  allSpent(kind: AgentKind): { until: number | null } | null {
    const st = this.read();
    const mine = st.accounts.filter((a) => a.kind === kind && !a.disabled);
    const rts = mine.map((a) => this.runtime(a.id));
    if (rts.some((r) => r.state === 'ready' || r.state === 'error')) return null;
    const times = rts.map((r) => r.limitedUntil).filter((t): t is number => t !== undefined);
    return { until: times.length > 0 ? Math.min(...times) : null };
  }

  markUsed(id: string): void {
    const rt = this.runtime(id);
    this.writeRuntime(id, { ...rt, state: 'ready', lastUsedAt: this.now() });
  }

  /** The account hit its limit: rests until `resetsAt` (or a re-check when nobody said). */
  markLimited(id: string, resetsAt: number | undefined, source: LimitSource = 'message'): number {
    const prev = this.runtimes()[id];
    const now = this.now();
    let until = resetsAt;
    let recheckAt: number | undefined;
    if (!until) {
      // Each unexplained limit in a row waits longer before the next try: 15 min, 30 min, then hourly.
      const prevGap =
        prev?.state === 'limited' && prev.recheckAt && prev.limitedAt
          ? prev.recheckAt - prev.limitedAt
          : 0;
      recheckAt = now + (RECHECK_STEPS_MS.find((s) => s > prevGap) ?? RECHECK_STEPS_MS.at(-1)!);
      until = recheckAt;
    }
    this.writeRuntime(id, {
      state: 'limited',
      limitedUntil: until,
      limitSource: resetsAt ? source : 'estimate',
      limitedAt: now,
      ...(recheckAt ? { recheckAt } : {}),
      ...(prev?.lastUsedAt ? { lastUsedAt: prev.lastUsedAt } : {}),
    });
    this.usageCache = null;
    this.d.bus?.emit({ type: 'ai.accounts.changed' });
    return until;
  }

  markSignedOut(id: string, why: string): void {
    this.writeRuntime(id, { state: 'signed_out', lastError: why.slice(0, 200) });
    this.d.bus?.emit({ type: 'ai.accounts.changed' });
  }

  /** Lifts a limit by hand ("Try it now"). */
  clearLimit(id: string): void {
    const rt = this.runtime(id);
    this.writeRuntime(id, {
      state: 'ready',
      ...(rt.lastUsedAt ? { lastUsedAt: rt.lastUsedAt } : {}),
    });
    this.d.bus?.emit({ type: 'ai.accounts.changed' });
  }

  /**
   * After a run: when an account other than the baton holder answered because the holder was spent, the baton moves
   * to it (auto mode), and the switch is announced.
   */
  afterRun(
    kind: AgentKind,
    answered: string,
    spent: readonly { id: string; resetsAt: number }[],
    scope: AccountSwitchEvent['scope'],
    sessionId?: string,
  ): void {
    this.markUsed(answered);
    const st = this.read();
    const holder = this.activeId(kind, st);
    if (spent.length === 0 || holder === answered) return;
    st.policies[kind] = { ...this.policy(kind, st), active: answered };
    this.write(st);
    const last = spent[spent.length - 1]!;
    this.emitSwitch({
      kind,
      from: last.id,
      to: answered,
      reason: 'limit',
      resetsAt: last.resetsAt,
      scope,
      ...(sessionId ? { sessionId } : {}),
    });
  }

  /** A ladder rung for one account: the agent, how to run it, and the name the user knows it by. */
  rung(a: AgentAccount): SessionLadderStep {
    return {
      kind: a.kind,
      ...(a.method === 'default' ? {} : { account: this.runOf(a) }),
      label: `${AGENT_LABELS[a.kind]} · ${a.label}`,
    };
  }

  /**
   * Who a session runs as, and who takes over at a limit: `kind`'s account (the pinned one, else the baton holder),
   * then its other ready accounts, then the ready accounts of the other agents in the chain's order.
   */
  sessionPlan(
    kind: AgentKind,
    accountId: string | undefined,
    chainKinds: readonly AgentKind[],
  ): SessionAccountPlan {
    const st = this.read();
    const all = this.candidatesAll(kind, accountId, st);
    const first =
      all[0] ??
      st.accounts.find((a) => a.id === (accountId ?? this.activeId(kind, st))) ??
      defaultAccount(kind);
    const ladder: SessionLadderStep[] = [];
    for (const a of all.slice(1)) ladder.push(this.rung(a));
    for (const k of chainKinds) {
      if (k === kind) continue;
      for (const a of this.candidatesAll(k, undefined, st)) ladder.push(this.rung(a));
    }
    return {
      current: this.rung(first),
      ladder: ladder.slice(0, 40),
      autoSwitch: this.policy(kind, st).autoSwitch,
    };
  }

  /** Every usable account of an agent, the first one first (whatever the auto-switch mode). */
  private candidatesAll(
    kind: AgentKind,
    firstId: string | undefined,
    st: AgentAccountsState,
  ): AgentAccount[] {
    const mine = orderAccounts(
      st.accounts.filter((a) => a.kind === kind && !a.disabled),
      this.policy(kind, st),
    );
    const head = firstId && mine.some((a) => a.id === firstId) ? firstId : this.activeId(kind, st);
    const ordered = [...mine.filter((a) => a.id === head), ...mine.filter((a) => a.id !== head)];
    return ordered.filter((a, i) => {
      if (i === 0 && firstId) return true;
      const rt = this.runtime(a.id);
      return rt.state === 'ready' || rt.state === 'error';
    });
  }

  /** Limits a session ran into (read from the host's session list): those accounts rest, and the switch is told. */
  noteSessionLimits(
    sessionId: string,
    limits: readonly { id: string; resetsAt?: number | undefined; at: number }[],
    seen: Set<string>,
  ): void {
    for (const l of limits) {
      const key = `${sessionId}:${l.id}:${l.at}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!this.get(l.id)) continue;
      this.markLimited(l.id, l.resetsAt);
    }
  }

  /** Every spent account of an agent made the next agent answer. */
  handedToAgent(
    kind: AgentKind,
    toKind: AgentKind,
    scope: AccountSwitchEvent['scope'],
    sessionId?: string,
  ): void {
    const spent = this.allSpent(kind);
    this.emitSwitch({
      kind,
      from: this.activeId(kind),
      to: null,
      toKind,
      reason: 'limit',
      scope,
      ...(spent?.until ? { resetsAt: spent.until } : {}),
      ...(sessionId ? { sessionId } : {}),
    });
  }

  /** Lifts limits whose reset passed; hands the baton back to the first pass when the policy says so. */
  tick(): void {
    const now = this.now();
    const all = this.runtimes();
    const st = this.read();
    let changed = false;
    for (const [id, rt] of Object.entries(all)) {
      if (rt.state !== 'limited' || rt.limitedUntil === undefined || rt.limitedUntil > now)
        continue;
      changed = true;
      all[id] = { state: 'ready', ...(rt.lastUsedAt ? { lastUsedAt: rt.lastUsedAt } : {}) };
      const a = st.accounts.find((x) => x.id === id);
      if (!a) continue;
      const p = this.policy(a.kind, st);
      const first = orderAccounts(
        st.accounts.filter((x) => x.kind === a.kind && !x.disabled),
        p,
      )[0];
      const holder = this.activeId(a.kind, st);
      if (p.autoSwitch === 'auto' && p.returnToFirst && first?.id === id && holder !== id) {
        st.policies[a.kind] = { ...p, active: id };
        this.d.store.setState(STATE, { accounts: st.accounts, policies: st.policies });
        this.emitSwitch({
          kind: a.kind,
          from: holder,
          to: id,
          reason: 'recovered',
          scope: 'settings',
        });
      } else {
        this.emitSwitch({ kind: a.kind, from: id, to: id, reason: 'recovered', scope: 'settings' });
      }
    }
    if (changed) {
      this.d.store.setState(RUNTIME, all);
      this.usageCache = null;
      this.d.bus?.emit({ type: 'ai.accounts.changed' });
    }
  }

  // ───────────────────────────── usage and logins (host) ─────────────────────────────

  async usage(refresh = false): Promise<AccountUsageResponse> {
    const now = this.now();
    if (!refresh && this.usageCache && now - this.usageCache.at < USAGE_CACHE_MS)
      return this.usageCache.value;
    this.usageInflight ??= this.readUsage().finally(() => {
      this.usageInflight = null;
    });
    const value = await this.usageInflight;
    this.usageCache = { at: this.now(), value };
    return value;
  }

  private async readUsage(): Promise<AccountUsageResponse> {
    const host = this.d.host();
    const st = this.read();
    const accounts: AccountUsage[] = await Promise.all(
      st.accounts.map(async (a): Promise<AccountUsage> => {
        let probe: ProbeUsage;
        if (!host?.accounts) {
          probe = { state: 'unavailable', reason: 'old_agent', windows: [] };
        } else {
          try {
            probe = (await host.accounts({
              op: 'usage',
              kind: a.kind,
              account: this.runOf(a),
            })) as ProbeUsage;
          } catch {
            probe = { state: 'error', reason: 'failed', windows: [] };
          }
        }
        const fromWindows = windowsResetAt(probe.windows);
        const now = this.now();
        if (fromWindows && fromWindows > now) {
          // The usage source knows best: a spent window is a limit until it resets.
          const rt = this.runtime(a.id);
          if (
            rt.state !== 'limited' ||
            rt.limitSource !== 'usage' ||
            rt.limitedUntil !== fromWindows
          ) {
            this.markLimited(a.id, fromWindows, 'usage');
          }
        }
        const rt = this.runtime(a.id);
        return {
          id: a.id,
          probe,
          limitedUntil: rt.state === 'limited' ? (rt.limitedUntil ?? null) : null,
          source: rt.state === 'limited' ? (rt.limitSource ?? null) : null,
          probedAt: now,
        };
      }),
    );
    return { accounts, fetchedAt: this.now() };
  }

  private hostOrThrow(): CockpitHost & { accounts: NonNullable<CockpitHost['accounts']> } {
    const host = this.d.host();
    if (!host?.accounts) {
      throw new AccountError(
        409,
        'no_host',
        'The agent host is not running or is too old: restart `pnpm agent`.',
      );
    }
    return host as CockpitHost & { accounts: NonNullable<CockpitHost['accounts']> };
  }

  async loginStart(id: string): Promise<AccountLoginState> {
    const a = this.get(id);
    if (!a) throw new AccountError(404, 'not_found', 'Unknown account.');
    const state = (await this.hostOrThrow().accounts({
      op: 'loginStart',
      kind: a.kind,
      account: this.runOf(a),
    })) as AccountLoginState;
    return this.noteLogin(a, state);
  }

  async loginState(id: string, loginId: string): Promise<AccountLoginState> {
    const a = this.get(id);
    if (!a) throw new AccountError(404, 'not_found', 'Unknown account.');
    const state = (await this.hostOrThrow().accounts({
      op: 'loginState',
      id: loginId,
    })) as AccountLoginState;
    return this.noteLogin(a, state);
  }

  async loginInput(loginId: string, text: string): Promise<AccountLoginState> {
    return (await this.hostOrThrow().accounts({
      op: 'loginInput',
      id: loginId,
      text,
    })) as AccountLoginState;
  }

  async loginCancel(loginId: string): Promise<void> {
    await this.hostOrThrow().accounts({ op: 'loginCancel', id: loginId });
  }

  /** Re-reads who an account is signed in as (after a login, or "Check again"). */
  async refreshIdentity(id: string): Promise<AccountIdentity> {
    const a = this.get(id);
    if (!a) throw new AccountError(404, 'not_found', 'Unknown account.');
    const identity = (await this.hostOrThrow().accounts({
      op: 'identity',
      kind: a.kind,
      account: this.runOf(a),
    })) as AccountIdentity;
    this.saveIdentity(a, identity);
    return identity;
  }

  private noteLogin(a: AgentAccount, state: AccountLoginState): AccountLoginState {
    if (state.done && state.identity) this.saveIdentity(a, state.identity);
    return state;
  }

  private saveIdentity(a: AgentAccount, identity: AccountIdentity): void {
    const st = this.read();
    const row = st.accounts.find((x) => x.id === a.id);
    if (!row) return;
    if (identity.email) row.email = identity.email;
    if (identity.plan) row.plan = identity.plan;
    const rt = this.runtime(a.id);
    if (!identity.loggedIn) this.writeRuntime(a.id, { state: 'signed_out' });
    else if (rt.state === 'signed_out') this.writeRuntime(a.id, { state: 'ready' });
    this.write(st);
  }
}

export class AccountError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AccountError';
  }
}
