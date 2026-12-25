import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import {
  FIGMA_READ_TOOLS,
  FIGMA_WRITE_TOOLS,
  figmaToolIsWrite,
  type FigmaToolsProfile,
  type SessionFigmaAccess,
  type SessionFigmaAccessPatch,
} from '@relay/shared';
import type { AuditWriter } from '../../audit/auditLog';
import { ActionError } from '../actionError';
import { AgentToolGrants, type GrantPersistence } from '../agentToolGrants';
import { BridgeUnavailableError, type FigmaBridge } from './bridgeClient';

/**
 * The Figma bridge tools as one agent session sees them. Each Claude session gets its own token, valid while that
 * session lives. The token decides whether the edit tools exist for it: without "Agent may edit Figma" they are left
 * out of the tool list and refused when called anyway. Edits act as whoever is signed in to the Figma desktop app.
 */
export class FigmaAgentTools {
  private readonly grants: AgentToolGrants;

  constructor(
    private readonly d: {
      bridge: FigmaBridge;
      audit: AuditWriter;
      /** Loopback address the agent's proxy process calls (`http://127.0.0.1:<port>`). */
      relayUrl: string;
      /** Ids of the sessions that are running or can resume. */
      liveSessions: () => Promise<string[]>;
      /** Keeps the session tokens across a restart. Unset = memory only. */
      persist?: GrantPersistence;
      now?: () => number;
    },
  ) {
    this.grants = new AgentToolGrants(d);
  }

  /** The tools for a new Claude session, or null when the bridge cannot serve agent sessions. */
  profileFor(want: { write: boolean }): FigmaToolsProfile | null {
    if (!this.d.bridge.callTool || !this.d.bridge.listTools) return null;
    const token = this.grants.issue(want.write);
    return { url: this.d.relayUrl, token, write: want.write };
  }

  bind(token: string, sessionId: string): void {
    this.grants.bind(token, sessionId);
  }

  revoke(token: string): void {
    this.grants.revoke(token);
  }

  /** What a session may do in Figma; `available: false` = it was started without the Figma tools. */
  access(sessionId: string): SessionFigmaAccess {
    const g = this.grants.forSession(sessionId);
    return g
      ? { available: true, write: g.write, fileKeys: g.fileKeys ?? [] }
      : { available: false, write: false, fileKeys: [] };
  }

  /** Turns a running session's Figma edits on (optionally for some files only) or off. */
  setAccess(sessionId: string, patch: SessionFigmaAccessPatch): SessionFigmaAccess {
    if (!this.grants.change(sessionId, patch)) {
      throw new ActionError(
        409,
        'figma_unavailable',
        'This chat was started without the Figma tools. Start a new Claude chat to use Figma.',
      );
    }
    return this.access(sessionId);
  }

  private allowed(name: string, write: boolean): boolean {
    if ((FIGMA_READ_TOOLS as readonly string[]).includes(name)) return true;
    return write && (FIGMA_WRITE_TOOLS as readonly string[]).includes(name);
  }

  async list(token: string | undefined): Promise<{ tools: Tool[]; write: boolean }> {
    const g = await this.grants.check(token);
    let tools: Tool[];
    try {
      tools = await this.d.bridge.listTools!();
    } catch (e) {
      if (e instanceof BridgeUnavailableError)
        throw new ActionError(503, 'bridge_unavailable', e.message);
      throw e;
    }
    return { tools: tools.filter((t) => this.allowed(t.name, g.write)), write: g.write };
  }

  async call(
    token: string | undefined,
    name: string,
    args: Record<string, unknown>,
  ): Promise<CallToolResult> {
    const g = await this.grants.check(token);
    if (!this.allowed(name, g.write)) {
      return {
        content: [
          {
            type: 'text',
            text: figmaToolIsWrite(name)
              ? `${name} changes the Figma file, and this session may only read Figma. List the change in your report instead; the user applies it, turns on Figma edits in the chat, or starts the card again with "Agent may edit Figma".`
              : `${name} is not a Figma tool this session can use.`,
          },
        ],
        isError: true,
      };
    }
    const limit = g.fileKeys ?? [];
    if (figmaToolIsWrite(name) && limit.length > 0) {
      const fileKey = typeof args.fileKey === 'string' ? args.fileKey : null;
      if (!fileKey || !limit.includes(fileKey)) {
        return {
          content: [
            {
              type: 'text',
              text: `This session may edit only these Figma files: ${limit.join(', ')}. Pass one of them as fileKey (list_files shows the open files). To edit another file, ask the user to allow it in the chat.`,
            },
          ],
          isError: true,
        };
      }
    }
    let result: CallToolResult;
    try {
      result = await this.d.bridge.callTool!(name, args);
    } catch (e) {
      return { content: [{ type: 'text', text: (e as Error).message }], isError: true };
    }
    if (figmaToolIsWrite(name)) {
      // Ids only: text content and SVG markup can be large.
      const ids = Object.fromEntries(
        Object.entries(args).filter(
          ([k, v]) =>
            /(^fileKey$|^nodeId$|^parentId$|Id$)/.test(k) &&
            (typeof v === 'string' || Array.isArray(v)),
        ),
      );
      this.d.audit.write({
        actor: 'user',
        action: `figma.${name}`,
        targetType: 'figma',
        targetId: String(args.nodeId ?? args.parentId ?? args.fileKey ?? name),
        before: null,
        after: { via: 'agent', sessionId: g.sessionId, ok: !result.isError, ...ids },
      });
    }
    return result;
  }
}
