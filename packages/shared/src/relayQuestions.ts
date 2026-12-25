import { z } from 'zod';
import type { ConversationEvent } from './cockpit';

/**
 * Questions with choices from an agent that has no question tool of its own (Codex, Cursor, Antigravity run headless:
 * one process per turn, nothing can wait for an answer). The agent ends its turn with one fenced block of JSON
 * (` ```relay-questions `); Relay shows it as the same card Claude's AskUserQuestion gets, and sends the answers back
 * as the next message. The prompt and the parser share this file so they can't drift apart.
 */

export const RELAY_QUESTIONS_FENCE = 'relay-questions';

const OptionSchema = z.object({
  label: z.string().trim().min(1).max(300),
  description: z.string().max(1_000).nullish(),
  recommended: z.boolean().optional(),
});

const QuestionSchema = z.object({
  question: z.string().trim().min(1).max(2_000),
  multiSelect: z.boolean().optional(),
  options: z.array(z.unknown()).max(12),
});

export type RelayQuestion = Extract<ConversationEvent, { k: 'ask' }>['questions'][number];

const FENCE_RE = new RegExp('```' + RELAY_QUESTIONS_FENCE + '[^\\n]*\\n([\\s\\S]*?)\\n?```', 'g');
const OPEN_RE = new RegExp('```' + RELAY_QUESTIONS_FENCE + '[^\\n]*(\\n[\\s\\S]*)?$');

/**
 * The questions in an agent answer (from its last ` ```relay-questions ` block) and the answer without that block, for
 * display. A block still being written (no closing fence yet) is hidden and gives no questions. Questions or options
 * that don't fit are dropped; JSON that does not parse gives no questions. Takes `{"questions": [...]}` or a bare list.
 */
export function parseRelayQuestions(markdown: string): {
  questions: RelayQuestion[];
  rest: string;
} {
  const blocks = [...markdown.matchAll(FENCE_RE)];
  let rest = markdown.replace(FENCE_RE, '');
  rest = rest.replace(OPEN_RE, '').trimEnd();
  const last = blocks.at(-1);
  if (!last) return { questions: [], rest };
  let raw: unknown;
  try {
    raw = JSON.parse(last[1]!);
  } catch {
    return { questions: [], rest };
  }
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { questions?: unknown } | null)?.questions)
      ? (raw as { questions: unknown[] }).questions
      : [];
  const seen = new Set<string>();
  const questions: RelayQuestion[] = [];
  for (const item of list.slice(0, 30)) {
    const q = QuestionSchema.safeParse(item);
    if (!q.success || seen.has(q.data.question)) continue;
    const labels = new Set<string>();
    const options: RelayQuestion['options'] = [];
    for (const o of q.data.options) {
      const r = OptionSchema.safeParse(o);
      if (!r.success || labels.has(r.data.label)) continue;
      labels.add(r.data.label);
      options.push({
        label: r.data.label,
        description: r.data.description?.trim() || null,
        ...(r.data.recommended ? { recommended: true } : {}),
      });
    }
    if (options.length === 0) continue;
    seen.add(q.data.question);
    questions.push({
      question: q.data.question,
      multiSelect: q.data.multiSelect === true,
      options,
    });
  }
  return { questions, rest };
}

/** How to write the block, for a prompt. */
export function relayQuestionsInstruction(): string {
  return `end your turn with exactly one fenced block tagged \`${RELAY_QUESTIONS_FENCE}\` that holds the whole round as JSON, then stop and wait. Relay shows it to me as a card with choices and sends my answers back as my next message. Use valid JSON (escape quotes and newlines):
\`\`\`${RELAY_QUESTIONS_FENCE}
{"questions": [
  {"question": "Q1 - <title>: <question>", "multiSelect": false, "options": [
    {"label": "<your recommended answer>", "description": "<what it means>", "recommended": true},
    {"label": "<another answer>", "description": "<what it means>"}
  ]}
]}
\`\`\``;
}
