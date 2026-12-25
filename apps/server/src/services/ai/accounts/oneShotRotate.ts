import { isAgentKind, kindOf, type AccountRun, type AiEngine, type AgentKind } from '@relay/shared';
import { AiError } from '../provider';
import type { AgentAccountService } from './accountService';
import { classifyLimit, simulatedLimit } from './limitDetect';

/**
 * One engine's answer, asked of its accounts in turn: the baton holder first, the next one when it is spent (auto
 * mode). Engines without accounts (the APIs, Hermes) are asked once, as before.
 */

export interface Rotated<T> {
  value: T;
  account?: { id: string; label: string };
  switchedFrom: { id: string; label: string }[];
}

/** Thrown when every account of the agent is spent: the next engine answers, without cooling this one. */
export class AccountsSpentError extends AiError {
  constructor(
    readonly kind: AgentKind,
    readonly until: number | null,
    message: string,
  ) {
    super('ai_failed', message);
    this.name = 'AccountsSpentError';
  }
}

export async function rotateAccounts<T>(
  accounts: AgentAccountService | undefined,
  engine: AiEngine,
  pinnedAccountId: string | undefined,
  attempt: (run: AccountRun | undefined) => Promise<T>,
): Promise<Rotated<T>> {
  const kind = kindOf(engine);
  if (!accounts || !kind || !isAgentKind(kind))
    return { value: await attempt(undefined), switchedFrom: [] };
  const list = accounts.candidates(kind, pinnedAccountId);
  if (list.length === 0) {
    const spent = accounts.allSpent(kind);
    const when = spent?.until ? ` until ${new Date(spent.until).toLocaleTimeString()}` : '';
    throw new AccountsSpentError(
      kind,
      spent?.until ?? null,
      `every ${kind} account is resting${when}`,
    );
  }
  const spentHere: { id: string; label: string; resetsAt: number }[] = [];
  let last: unknown;
  for (const { account, run } of list) {
    try {
      const sim = simulatedLimit(account.id);
      if (sim) throw new AiError('ai_failed', sim);
      const value = await attempt(account.method === 'default' ? undefined : run);
      accounts.afterRun(kind, account.id, spentHere, 'oneshot');
      return {
        value,
        account: { id: account.id, label: account.label },
        switchedFrom: spentHere.map(({ id, label }) => ({ id, label })),
      };
    } catch (e) {
      const hit = classifyLimit((e as Error).message);
      if (!hit) throw e;
      const until = accounts.markLimited(account.id, hit.resetsAt);
      spentHere.push({ id: account.id, label: account.label, resetsAt: until });
      last = e;
      if (accounts.policy(kind).autoSwitch !== 'auto') {
        accounts.emitAsk(kind, account.id, until);
        break;
      }
    }
  }
  const spent = accounts.allSpent(kind);
  throw new AccountsSpentError(
    kind,
    spent?.until ?? null,
    `${(last as Error | undefined)?.message ?? 'limit reached'} (every ${kind} account tried)`,
  );
}
