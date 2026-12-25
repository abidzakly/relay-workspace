import { z } from 'zod';
import type { Finding } from './testBench';

/**
 * A Cockpit session tied to a branch's Test Bench (sent there by Fix with AI, or continuing such a session). It reads
 * the bench's findings and proposes changes to them as suggested actions (`finding-add`, `finding-close`, see
 * `relayActions.ts`); the user applies each with a click. It never changes the bench itself.
 */

export const SessionBenchLinkSchema = z.object({
  repoId: z.string().min(1).max(100),
  branch: z.string().min(1).max(250),
});
export type SessionBenchLink = z.infer<typeof SessionBenchLinkSchema>;

/** The bench page of a link, as "Back to test device" opens it. */
export const benchPath = (l: SessionBenchLink): string =>
  `/test-bench/${l.repoId}?branch=${encodeURIComponent(l.branch)}`;

/** The link a bench path names (`returnTo` of Fix with AI); null when it is not one. */
export function benchLinkOf(path: string | null | undefined): SessionBenchLink | null {
  const m = /^\/test-bench\/([a-z0-9-]+)\?branch=([^\s#&]+)$/.exec(path ?? '');
  if (!m) return null;
  try {
    return { repoId: m[1]!, branch: decodeURIComponent(m[2]!) };
  } catch {
    return null;
  }
}

/** MCP server name of Relay's read-only Test Bench tools (`mcp__test_bench__list_findings`). */
export const BENCH_MCP_NAME = 'test_bench';
export const BENCH_READ_TOOLS = ['list_findings', 'get_finding'] as const;
export const BENCH_SESSION_TOKEN_HEADER = 'x-bench-session-token';

/** What the host needs to give a session the Test Bench tools: Relay's loopback address and the session's token. */
export const BenchToolsProfileSchema = z
  .object({
    url: z.string().regex(/^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/),
    token: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/),
    write: z.literal(false),
  })
  .strict();
export type BenchToolsProfile = z.infer<typeof BenchToolsProfileSchema>;

/** One line per finding, as the agent reads the list. */
export function benchFindingLine(f: Finding): string {
  return `- ${f.id} [${f.severity}] ${f.status}: ${f.title}`;
}

/** The findings as the agent is told them: open work first, closed last. */
export function benchFindingList(findings: readonly Finding[]): string {
  if (findings.length === 0) return '(no findings yet)';
  const rank = { open: 0, fixing: 1, fixed: 2, verified: 3, wontfix: 4 } as const;
  return [...findings]
    .sort((a, b) => rank[a.status] - rank[b.status] || a.createdAt - b.createdAt)
    .map(benchFindingLine)
    .join('\n');
}

/**
 * What a linked session is told on its first message: how to propose Test Bench changes, and the current findings.
 * `tools`: it has the `test_bench` MCP tools to read them again.
 */
export function benchSessionNote(
  link: SessionBenchLink,
  findings: readonly Finding[],
  tools: boolean,
): string {
  return `Test Bench (Relay): this session works on the Test Bench findings of branch ${link.branch}. When our discussion settles that a finding is not a bug or out of scope, that it already works, or that there is a new problem to log, propose the change as a suggested action in your reply's \`relay-actions\` block. I apply it with a click (I can edit it first). Never change the Test Bench any other way.
- Close a finding: {"kind": "finding-close", "label": "<short label>", "id": "<finding id>", "status": "wontfix", "reason": "<why, one or two sentences>"}. Use "wontfix" for not a bug or out of scope, "verified" for already works and needs no change.
- Log a new finding: {"kind": "finding-add", "label": "<short label>", "title": "<what is wrong>", "severity": "blocker" | "major" | "minor" | "cosmetic", "description": "<context>", "steps": "<steps to reproduce>", "expected": "<expected>", "actual": "<actual>", "images": ["<file name of an image attached in this chat>"]}. Leave out the fields you do not know; "images" only names images I attached here.
${tools ? `Read the findings again any time with ${`mcp__${BENCH_MCP_NAME}__list_findings`} and ${`mcp__${BENCH_MCP_NAME}__get_finding`}.\n` : ''}Findings now (id [severity] status: title):
${benchFindingList(findings)}`;
}

/** What a linked session is told when the findings changed since it was last told. */
export function benchChangedNote(findings: readonly Finding[]): string {
  return `Test Bench findings changed since I last told you (id [severity] status: title):
${benchFindingList(findings)}`;
}

/** What the agent was last told, to tell it again only when the list changed. */
export const benchSignature = (findings: readonly Finding[]): string =>
  findings
    .map((f) => `${f.id}:${f.status}:${f.severity}:${f.title}`)
    .sort()
    .join('|');
