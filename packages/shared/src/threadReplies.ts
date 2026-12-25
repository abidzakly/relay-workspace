import { z } from 'zod';
import { DiscussionIdSchema, REPLY_BODY_MAX } from './mrActions';

/**
 * Draft replies to reviewer threads. An agent that fixed MR threads ends its answer with one fenced block of JSON
 * (` ```relay-replies `), one entry per thread. The Cockpit turns that block into a card where the user edits each
 * draft, then pushes and posts them. The prompt and the parser share this file so they can't drift apart.
 */

export const THREAD_REPLIES_FENCE = 'relay-replies';

export const ThreadReplyDraftSchema = z.object({
  /** The thread's number in the prompt (`## Thread N`). */
  thread: z.number().int().positive(),
  discussion: DiscussionIdSchema,
  /** The reviewer the reply answers (GitLab username), when the agent gave it. */
  reviewer: z.string().max(100).nullish(),
  /** Short sha of the commit that addresses the thread; null when no commit does (already done, disagree). */
  commit: z
    .string()
    .regex(/^[0-9a-f]{4,40}$/i)
    .nullish(),
  reply: z
    .string()
    .max(REPLY_BODY_MAX)
    .refine((s) => s.trim().length > 0),
});
export type ThreadReplyDraft = z.infer<typeof ThreadReplyDraftSchema>;

const FENCE_RE = new RegExp('```' + THREAD_REPLIES_FENCE + '[^\\n]*\\n([\\s\\S]*?)\\n?```', 'g');
const OPEN_RE = new RegExp('```' + THREAD_REPLIES_FENCE + '[^\\n]*(\\n[\\s\\S]*)?$');

/**
 * The drafts in an agent answer (from its last ` ```relay-replies ` block) and the answer without that block, for
 * display. A block still being written (no closing fence yet) is hidden and gives no drafts. Entries that don't
 * fit the schema are dropped; JSON that does not parse gives no drafts.
 */
export function parseThreadReplies(markdown: string): {
  drafts: ThreadReplyDraft[];
  rest: string;
} {
  const blocks = [...markdown.matchAll(FENCE_RE)];
  let rest = markdown.replace(FENCE_RE, '');
  // A block the agent is still streaming: hide its raw JSON until it is complete.
  rest = rest.replace(OPEN_RE, '').trimEnd();
  const last = blocks.at(-1);
  if (!last) return { drafts: [], rest };
  let raw: unknown;
  try {
    raw = JSON.parse(last[1]!);
  } catch {
    return { drafts: [], rest };
  }
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const drafts: ThreadReplyDraft[] = [];
  for (const item of list) {
    const r = ThreadReplyDraftSchema.safeParse(item);
    if (!r.success || seen.has(r.data.discussion)) continue;
    seen.add(r.data.discussion);
    drafts.push({ ...r.data, reply: r.data.reply.trim() });
  }
  return { drafts, rest };
}

/** The closing instruction of a thread-fix prompt: the readable list, then the machine-readable block. */
export function threadRepliesInstruction(threads: readonly { n: number; id: string }[]): string {
  const one = threads.length === 1;
  const example = threads
    .map(
      (t) =>
        `  {"thread": ${t.n}, "discussion": "${t.id}", "reviewer": "<username>", "commit": "<short sha, or null>", "reply": "<draft reply>"}`,
    )
    .join(',\n');
  return `Finish with ${one ? 'a short entry for the thread' : 'a list, one entry per thread'}: #, the commit that addresses it (short sha), and a draft reply for the reviewer, short and in the reviewer's language. Write a reply for EVERY thread, also the ones that needed no change or that you disagree with: say why.
Then end your answer with exactly one fenced block tagged \`${THREAD_REPLIES_FENCE}\` that holds the same replies as JSON. Relay reads it to let me edit, push and post them, so keep the discussion ids exactly as given and use valid JSON (escape quotes and newlines):
\`\`\`${THREAD_REPLIES_FENCE}
[
${example}
]
\`\`\`
Do not post the replies yourself; I will review them first.`;
}
