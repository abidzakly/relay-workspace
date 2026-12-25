import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SESSION_SEARCH_MAX, SESSION_SEARCH_MIN } from '@relay/shared';
import type { ChatStorageService } from '../../services/cockpit/chatStorage/chatStorageService';
import { parseWith, wrapAction } from '../errors';
import { wrapCockpit } from './cockpit';

/** Settings → Storage → Chats and the Cockpit size badge. Private dashboard listener, like the other cockpit routes. */

const run = <T>(fn: () => Promise<T> | T) => wrapAction(() => wrapCockpit(async () => fn()));
const Params = z.object({ id: z.string().regex(/^[0-9a-f-]{36}$/) });
const SearchQuery = z.object({
  q: z.string().trim().min(SESSION_SEARCH_MIN).max(SESSION_SEARCH_MAX),
});

export function registerChatStorageRoutes(app: FastifyInstance, svc: ChatStorageService): void {
  app.get('/api/cockpit/chat-storage', async () => run(() => svc.report()));
  // The Cockpit's "search messages" (sidebar and agent bubble).
  app.get('/api/cockpit/chat-storage/search', async (req) => {
    const { q } = parseWith(SearchQuery, req.query);
    return run(() => svc.search(q));
  });
  app.get('/api/cockpit/chat-storage/:id/breakdown', async (req) => {
    const { id } = parseWith(Params, req.params);
    return run(() => svc.breakdown(id));
  });
  app.post('/api/cockpit/chat-storage/:id/slim', async (req) => {
    const { id } = parseWith(Params, req.params);
    return run(() => svc.slim(id));
  });
  app.post('/api/cockpit/chat-storage/:id/delete', async (req) => {
    const { id } = parseWith(Params, req.params);
    return run(() => svc.remove(id));
  });
}
