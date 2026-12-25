import { AsyncLocalStorage } from 'node:async_hooks';
import { ACCOUNT_ID_RE, isAgentKind, type AgentKind } from '@relay/shared';
import type { FastifyInstance } from 'fastify';

/**
 * The agent (and account) the user picked next to the text box a request came from, carried by the request headers
 * `x-relay-agent` / `x-relay-account`. Every AI answer and every message to an agent session made while handling that
 * request follows it, without each route and service taking an `agent` argument. No header = Settings' chain, as before.
 */

export interface AgentPin {
  kind: AgentKind;
  model?: string | undefined;
  accountId?: string | undefined;
}

const store = new AsyncLocalStorage<AgentPin>();

export function currentPin(): AgentPin | undefined {
  return store.getStore();
}

export function registerAgentPinHook(app: FastifyInstance): void {
  app.addHook('onRequest', (req, _reply, done) => {
    const kind = req.headers['x-relay-agent'];
    const account = req.headers['x-relay-account'];
    if (typeof kind === 'string' && isAgentKind(kind)) {
      const accountId =
        typeof account === 'string' && ACCOUNT_ID_RE.test(account) && account.startsWith(`${kind}:`)
          ? account
          : undefined;
      store.run({ kind, ...(accountId ? { accountId } : {}) }, done);
      return;
    }
    done();
  });
}
