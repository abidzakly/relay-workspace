import type { FastifyInstance } from 'fastify';
import {
  ChatProjectCreateSchema,
  ChatProjectIdSchema,
  ChatProjectPatchSchema,
  ChatSessionPatchSchema,
  ChatSettingsSchema,
  ChatStartSchema,
  SessionFigmaAccessPatchSchema,
} from '@relay/shared';
import { z } from 'zod';
import type { ChatService } from '../../services/cockpit/chats';
import { CockpitHostError, type CockpitHost } from '../../services/cockpit/host';
import type { CockpitSessionService } from '../../services/cockpit/sessionService';
import { parseWith, wrapAction } from '../errors';
import { wrapCockpit } from './cockpit';

/**
 * Cockpit chats: plain chats and projects in any folder the host allows, like the Claude Code CLI. Same private
 * dashboard listener as the other cockpit routes.
 */

const run = <T>(fn: () => Promise<T> | T) => wrapAction(() => wrapCockpit(async () => fn()));
const SessionParams = z.object({ id: z.string().regex(/^[0-9a-f-]{36}$/) });
const ProjectParams = z.object({ id: ChatProjectIdSchema });
const PickBody = z.object({ start: z.string().trim().min(1).max(1024).optional() }).strict();
const AttachmentQuery = z.object({ path: z.string().min(1).max(4096) });

export function registerCockpitChatRoutes(
  app: FastifyInstance,
  d: { chats: ChatService; sessions: CockpitSessionService; host: CockpitHost },
): void {
  const outdated = () =>
    new CockpitHostError(
      'host_agent_outdated',
      'Update the host agent (restart `pnpm agent`) for Agent Reach.',
      501,
    );
  // Agent Reach: read pasted links. Status reads only; install runs on the host and is logged.
  app.get('/api/cockpit/agent-reach', async (req) =>
    run(() => {
      if (!d.host.agentReachStatus) throw outdated();
      return d.host.agentReachStatus((req.query as { refresh?: string }).refresh === '1');
    }),
  );
  app.post('/api/cockpit/agent-reach/install', async (req) =>
    run(() => {
      if (!d.host.agentReachInstall) throw outdated();
      req.log.info('cockpit: user installs or updates Agent Reach');
      return d.host.agentReachInstall();
    }),
  );
  app.get('/api/cockpit/chats/config', async () => run(() => d.chats.config()));
  app.put('/api/cockpit/chats/config', async (req) => {
    const { home } = parseWith(ChatSettingsSchema, req.body);
    return run(() => d.chats.setHome(home));
  });
  // Opens a dialog on the computer; changes nothing, so no audit row.
  app.post('/api/cockpit/chats/pick-folder', async (req) => {
    const { start } = parseWith(PickBody, req.body ?? {});
    return run(() => d.chats.pick(start));
  });
  app.post('/api/cockpit/chats/projects', async (req) => {
    const body = parseWith(ChatProjectCreateSchema, req.body);
    return run(() => d.chats.createProject(body));
  });
  app.patch('/api/cockpit/chats/projects/:id', async (req) => {
    const { id } = parseWith(ProjectParams, req.params);
    const { name } = parseWith(ChatProjectPatchSchema, req.body);
    return run(() => d.chats.renameProject(id, name));
  });
  app.delete('/api/cockpit/chats/projects/:id', async (req) => {
    const { id } = parseWith(ProjectParams, req.params);
    return run(async () => {
      await d.chats.removeProject(id);
      return { ok: true };
    });
  });
  app.post('/api/cockpit/chats', async (req) => {
    const body = parseWith(ChatStartSchema, req.body ?? {});
    return run(() => d.chats.start(body));
  });
  // Rename any session; pin or move a chat.
  app.patch('/api/cockpit/sessions/:id', async (req) => {
    const { id } = parseWith(SessionParams, req.params);
    const patch = parseWith(ChatSessionPatchSchema, req.body);
    return run(() => d.chats.update(id, patch));
  });
  // The chat's Figma switch: read, then turn edits on (optionally for some files only) or off.
  app.get('/api/cockpit/sessions/:id/figma', async (req) => {
    const { id } = parseWith(SessionParams, req.params);
    return run(() => d.sessions.figmaAccess(id));
  });
  app.put('/api/cockpit/sessions/:id/figma', async (req) => {
    const { id } = parseWith(SessionParams, req.params);
    const patch = parseWith(SessionFigmaAccessPatchSchema, req.body);
    req.log.info(
      { sessionId: id, write: patch.write, files: patch.fileKeys.length },
      'cockpit: user changes Figma edits of a session',
    );
    return run(() => d.sessions.setFigmaAccess(id, patch));
  });
  app.post('/api/cockpit/sessions/:id/pause', async (req) => {
    const { id } = parseWith(SessionParams, req.params);
    return run(async () => {
      await d.sessions.pause(id);
      return { ok: true };
    });
  });
  // The open Cockpit looked at a session's finished turn: it turns idle and its "finished" notice is not sent.
  app.post('/api/cockpit/sessions/:id/seen', async (req) => {
    const { id } = parseWith(SessionParams, req.params);
    return run(async () => {
      await d.sessions.markSeen(id);
      return { ok: true };
    });
  });
  // "Rename with AI" (sidebar, several sessions at once): named again from the first message.
  app.post('/api/cockpit/sessions/:id/rename-ai', async (req) => {
    const { id } = parseWith(SessionParams, req.params);
    return run(() => d.sessions.renameWithAi(id));
  });
  // An image sent with a message, shown again in the chat (the host serves only that session's saved images).
  app.get('/api/cockpit/sessions/:id/attachment', async (req, reply) => {
    const { id } = parseWith(SessionParams, req.params);
    const { path } = parseWith(AttachmentQuery, req.query);
    const img = await run(() => d.sessions.attachment(id, path));
    return reply
      .type(img.mime)
      .header('cache-control', 'private, max-age=3600')
      .header('x-content-type-options', 'nosniff')
      .send(img.data);
  });
}
