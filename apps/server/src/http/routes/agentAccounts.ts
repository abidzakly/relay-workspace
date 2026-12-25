import {
  AccountHueSchema,
  AgentKindSchema,
  AutoSwitchSchema,
  engineOf,
  type AgentAccountsView,
  type AccountUsageResponse,
} from '@relay/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AccountError, type AgentAccountService } from '../../services/ai/accounts/accountService';
import { HttpError, parseWith } from '../errors';
import { AiError } from '../../services/ai/provider';
import { AccountsSpentError, rotateAccounts } from '../../services/ai/accounts/oneShotRotate';

/**
 * Agent accounts (Settings > AI > Accounts & limits): the passes per agent, the baton, logins started from Relay, and
 * each pass's plan usage and reset time. Keys go in, never come back out (`hasKey` only).
 */

const AddSchema = z.object({
  kind: AgentKindSchema,
  label: z.string().trim().min(1).max(40),
  hue: AccountHueSchema,
  method: z.enum(['login', 'apiKey']),
  key: z.string().trim().min(8).max(500).optional(),
});

const PatchSchema = z.object({
  label: z.string().trim().min(1).max(40).optional(),
  hue: AccountHueSchema.optional(),
  disabled: z.boolean().optional(),
});

const PolicySchema = z.object({
  autoSwitch: AutoSwitchSchema.optional(),
  returnToFirst: z.boolean().optional(),
});

const IdParams = z.object({ id: z.string().min(3).max(64) });
const LoginParams = z.object({ id: z.string().min(3).max(64), loginId: z.string().uuid() });

async function guard<T>(fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AccountError) throw new HttpError(e.status, e.code, e.message);
    throw e;
  }
}

export function registerAgentAccountRoutes(
  app: FastifyInstance,
  d: { accounts: AgentAccountService; audit?: (what: string, id: string) => void },
): void {
  const { accounts } = d;
  if (process.env.RELAY_SIMULATE_LIMIT) registerSimulateRoute(app, accounts);

  app.get('/api/ai/accounts', async (): Promise<AgentAccountsView> => accounts.view());

  app.get('/api/ai/accounts/usage', async (req): Promise<AccountUsageResponse> =>
    accounts.usage((req.query as { refresh?: string } | undefined)?.refresh === '1'),
  );

  app.post('/api/ai/accounts', async (req) =>
    guard(() => {
      const body = parseWith(AddSchema, req.body);
      if (body.method === 'apiKey' && !body.key) {
        throw new HttpError(422, 'validation', 'An API-key account needs its key.');
      }
      const a = accounts.add(body);
      d.audit?.('add', a.id);
      return a;
    }),
  );

  app.patch('/api/ai/accounts/:id', async (req) =>
    guard(() =>
      accounts.update(parseWith(IdParams, req.params).id, parseWith(PatchSchema, req.body)),
    ),
  );

  app.delete('/api/ai/accounts/:id', async (req) =>
    guard(async () => {
      const { id } = parseWith(IdParams, req.params);
      await accounts.remove(id);
      d.audit?.('remove', id);
      return { ok: true };
    }),
  );

  app.put('/api/ai/accounts/:id/key', async (req) =>
    guard(() => {
      const { id } = parseWith(IdParams, req.params);
      const { key } = parseWith(
        z.object({ key: z.string().trim().min(8).max(500).nullable() }),
        req.body,
      );
      accounts.setKey(id, key);
      d.audit?.(key ? 'key.set' : 'key.clear', id);
      return { ok: true };
    }),
  );

  app.post('/api/ai/accounts/:id/activate', async (req) =>
    guard(() => {
      accounts.activate(parseWith(IdParams, req.params).id, 'manual');
      return accounts.view();
    }),
  );

  /** "Try it now": lifts a rest early (the next call tells whether it really recovered). */
  app.post('/api/ai/accounts/:id/clear-limit', async (req) =>
    guard(() => {
      accounts.clearLimit(parseWith(IdParams, req.params).id);
      return { ok: true };
    }),
  );

  app.post('/api/ai/accounts/:id/identity', async (req) =>
    guard(() => accounts.refreshIdentity(parseWith(IdParams, req.params).id)),
  );

  app.post('/api/ai/accounts/reorder', async (req) =>
    guard(() => {
      const { kind, ids } = parseWith(
        z.object({ kind: AgentKindSchema, ids: z.array(z.string().max(64)).max(50) }),
        req.body,
      );
      accounts.reorder(kind, ids);
      return accounts.view();
    }),
  );

  app.patch('/api/ai/accounts/policy/:kind', async (req) =>
    guard(() => {
      const { kind } = parseWith(z.object({ kind: AgentKindSchema }), req.params);
      return accounts.setPolicy(kind, parseWith(PolicySchema, req.body));
    }),
  );

  app.post('/api/ai/accounts/:id/login', async (req) =>
    guard(() => accounts.loginStart(parseWith(IdParams, req.params).id)),
  );

  app.get('/api/ai/accounts/:id/login/:loginId', async (req) =>
    guard(() => {
      const p = parseWith(LoginParams, req.params);
      return accounts.loginState(p.id, p.loginId);
    }),
  );

  app.post('/api/ai/accounts/:id/login/:loginId/input', async (req) =>
    guard(() => {
      const p = parseWith(LoginParams, req.params);
      const { text } = parseWith(z.object({ text: z.string().min(1).max(4000) }), req.body);
      return accounts.loginInput(p.loginId, text);
    }),
  );

  app.delete('/api/ai/accounts/:id/login/:loginId', async (req) =>
    guard(async () => {
      await accounts.loginCancel(parseWith(LoginParams, req.params).loginId);
      return { ok: true };
    }),
  );
}

const SimulateSchema = z.object({
  kind: AgentKindSchema,
  minutes: z
    .number()
    .min(0.1)
    .max(60 * 24 * 7)
    .default(3),
  /** The agent that answers when every account of `kind` is spent. */
  toKind: AgentKindSchema.optional(),
});

/**
 * Dev only (registered when `RELAY_SIMULATE_LIMIT` is set): one pretend answer from `kind` whose baton holder is out
 * of plan, resetting `minutes` from now. It runs the real rotation, so the notices, countdowns and baton all move as
 * they would; no agent is called.
 */
function registerSimulateRoute(app: FastifyInstance, accounts: AgentAccountService): void {
  app.post('/api/ai/accounts/dev/simulate', async (req) => {
    const b = parseWith(SimulateSchema, req.body);
    let first = true;
    const resets = new Date(Date.now() + b.minutes * 60_000).toISOString();
    try {
      const r = await rotateAccounts(accounts, engineOf(b.kind), undefined, async () => {
        if (first) {
          first = false;
          throw new AiError('ai_failed', `You've hit your limit (simulated) · resets ${resets}`);
        }
        return 'ok';
      });
      return { answeredBy: r.account ?? null, switchedFrom: r.switchedFrom };
    } catch (e) {
      if (!(e instanceof AccountsSpentError)) throw e;
      if (!b.toKind) throw new HttpError(409, 'accounts_spent', e.message);
      accounts.handedToAgent(b.kind, b.toKind, 'oneshot');
      return { answeredBy: null, handedTo: b.toKind };
    }
  });
}
