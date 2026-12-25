import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import {
  benchFindingList,
  type BenchToolsProfile,
  type SessionBenchLink,
  type TestBenchState,
} from '@relay/shared';
import { z } from 'zod';
import { AgentToolGrants, type GrantPersistence } from '../agentToolGrants';

/**
 * The read-only Test Bench tools as one agent session sees them. Every MCP session gets a token (a session's MCP
 * servers are fixed when it starts), but the tools answer only for a session tied to a bench (Fix with AI, or one
 * continuing it). They never change the bench: the agent proposes changes as suggested actions the user applies.
 */

const TOOLS: Tool[] = [
  {
    name: 'list_findings',
    description:
      "The Test Bench findings of this session's branch, as they are now: id, severity, status and title, open work first.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_finding',
    description:
      'One finding in full: its acceptance criterion, description, steps, expected, actual, images (with the marks drawn on them), Figma labels and fix commit.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The finding id, as list_findings gives it.' },
      },
      required: ['id'],
    },
  },
];

const GetArgs = z.object({ id: z.string().trim().min(1).max(80) });

const text = (t: string, isError = false): CallToolResult => ({
  content: [{ type: 'text', text: t }],
  ...(isError ? { isError: true } : {}),
});

/** A finding as `get_finding` gives it. */
export function findingDetail(st: TestBenchState, id: string): string | null {
  const f = st.findings.find((x) => x.id === id);
  if (!f) return null;
  const ac = f.acKey ? st.body?.ac.find((a) => a.key === f.acKey)?.text : undefined;
  const parent = f.parentId ? st.findings.find((x) => x.id === f.parentId) : undefined;
  const block = (label: string, v: string) =>
    v.trim() ? `${label}:\n${v.trim().replace(/^/gm, '  ')}` : null;
  return [
    `${f.title}`,
    `id ${f.id} · ${f.severity} · ${f.status} · logged by ${f.source === 'ai' ? 'the AI tester' : 'a person'}`,
    ac ? `Acceptance criterion: ${ac}` : null,
    parent ? `Follow-up of ${parent.id} (${parent.title})` : null,
    block('Description', f.description),
    block('Steps', f.steps),
    block('Expected', f.expected),
    block('Actual', f.actual),
    f.images.length
      ? `Images: ${f.images
          .map((i) =>
            i.marks?.length
              ? `${i.name} (marks: ${i.marks.map((m) => `@${m.id}`).join(', ')})`
              : i.name,
          )
          .join(', ')} (Fix with AI hands them over as files)`
      : null,
    f.figma.length ? `Figma: ${f.figma.map((l) => `@figma:${l.label}`).join(', ')}` : null,
    f.fixCommitSha ? `Fix commit: ${f.fixCommitSha}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

export class BenchAgentTools {
  private readonly grants: AgentToolGrants;

  constructor(
    private readonly d: {
      /** The bench a session is tied to. */
      link: (sessionId: string) => SessionBenchLink | undefined;
      state: (repoId: string, branch: string) => Promise<TestBenchState>;
      relayUrl: string;
      liveSessions: () => Promise<string[]>;
      persist?: GrantPersistence;
      now?: () => number;
    },
  ) {
    this.grants = new AgentToolGrants(d);
  }

  /** The tools for a new session. */
  profileFor(): BenchToolsProfile {
    return { url: this.d.relayUrl, token: this.grants.issue(false), write: false };
  }

  bind(token: string, sessionId: string): void {
    this.grants.bind(token, sessionId);
  }

  revoke(token: string): void {
    this.grants.revoke(token);
  }

  async list(token: string | undefined): Promise<{ tools: Tool[] }> {
    await this.grants.check(token);
    return { tools: TOOLS };
  }

  async call(
    token: string | undefined,
    name: string,
    args: Record<string, unknown>,
  ): Promise<CallToolResult> {
    const g = await this.grants.check(token);
    const link = g.sessionId ? this.d.link(g.sessionId) : undefined;
    if (!link) {
      return text(
        'This session is not tied to a Test Bench, so the test_bench tools are off. They work in a session sent by Test Bench → Fix with AI, or one continuing it.',
        true,
      );
    }
    try {
      const st = await this.d.state(link.repoId, link.branch);
      if (name === 'list_findings') {
        return text(
          `Test Bench of ${link.branch} (id [severity] status: title):\n${benchFindingList(st.findings)}`,
        );
      }
      if (name === 'get_finding') {
        const { id } = GetArgs.parse(args);
        const detail = findingDetail(st, id);
        return detail ? text(detail) : text(`No finding ${id} on this bench.`, true);
      }
      return text(`${name} is not a test_bench tool.`, true);
    } catch (e) {
      if (e instanceof z.ZodError)
        return text(`Bad arguments: ${e.issues[0]?.message ?? ''}`, true);
      return text(`The Test Bench could not be read: ${(e as Error).message}`, true);
    }
  }
}
