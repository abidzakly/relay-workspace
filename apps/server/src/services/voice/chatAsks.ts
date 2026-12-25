import type { ConversationCommand } from '@relay/shared';
import { openAsks, type AskEvent } from '../cockpit/staleAsks';

/**
 * The cards a Cockpit chat is waiting on (a plan to approve, questions, a tool permission), as Jarvis reads and answers
 * them by voice. Pure helpers; `RelayAgentTools` does the reading and sending.
 */

const clip = (s: string | null | undefined, n: number): string => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** The open cards of a chat log, oldest first. */
export const pendingAsks = (log: string): AskEvent[] => [...openAsks(log).values()];

/** One open card, trimmed to what the model needs to read it out and answer it. */
export function spokenAsk(a: AskEvent) {
  if (a.ask === 'plan') {
    return {
      askId: a.id,
      kind: 'plan' as const,
      plan: clip(a.plan, 1500),
      ...(a.exec
        ? { execModel: `${a.exec.model}${a.exec.effort ? ` (${a.exec.effort})` : ''}` }
        : {}),
    };
  }
  if (a.ask === 'question') {
    return {
      askId: a.id,
      kind: 'question' as const,
      questions: a.questions.map((q, i) => ({
        n: i + 1,
        question: clip(q.question, 300),
        multiSelect: q.multiSelect,
        options: q.options.map((o) => ({
          label: o.label,
          ...(o.description ? { description: clip(o.description, 120) } : {}),
          ...(o.recommended ? { recommended: true } : {}),
        })),
      })),
    };
  }
  return {
    askId: a.id,
    kind: 'permission' as const,
    tool: a.tool,
    what: clip(a.detail ?? a.summary, 200),
  };
}

/** The chat a Relay page shows (`/cockpit?…&session=<id>`), or null. */
export function sessionFromPage(page: string | null | undefined): string | null {
  if (!page?.startsWith('/cockpit')) return null;
  const qs = page.indexOf('?');
  if (qs < 0) return null;
  const id = new URLSearchParams(page.slice(qs + 1)).get('session');
  return id && /^[a-z0-9-]{8,64}$/.test(id) ? id : null;
}

/** The page the tab that heard the user has open, set for one ask. */
export class OpenPage {
  private path: string | null = null;
  set(path: string | null | undefined): void {
    this.path = path?.trim() ? path.trim().slice(0, 500) : null;
  }
  get(): string | null {
    return this.path;
  }
}

export const ANSWER_ACTIONS = [
  'approve',
  'reject',
  'revise',
  'discuss',
  'split',
  'allow',
  'deny',
  'answer',
] as const;
export type AnswerAction = (typeof ANSWER_ACTIONS)[number];

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/\((?:recommended|rekomendasi)\)/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * The model's answers mapped onto the card: keys may be the question text, its number ("1", "Q1") or a close match;
 * each value is a label, several labels joined by ", " (multi-select), or free text (the card's "Other").
 * Returns the answers keyed by the exact question text, or the questions still missing.
 */
export function mapAnswers(
  ask: AskEvent,
  given: Record<string, unknown>,
): { answers: Record<string, string> } | { missing: string[] } {
  const entries = Object.entries(given).flatMap(([k, v]) =>
    typeof v === 'string' && v.trim()
      ? [[k, v.trim()] as const]
      : Array.isArray(v) && v.some((x) => typeof x === 'string' && x.trim())
        ? [[k, v.filter((x): x is string => typeof x === 'string').join(', ')] as const]
        : [],
  );
  const answers: Record<string, string> = {};
  const missing: string[] = [];
  ask.questions.forEach((q, i) => {
    const hit = entries.find(([k]) => {
      const n = k.replace(/^q/i, '').trim();
      return k === q.question || n === String(i + 1) || norm(k) === norm(q.question);
    });
    if (!hit) {
      missing.push(q.question);
      return;
    }
    // A label said loosely ("the recommended one" is the model's job; "option two" too) snaps to the exact label.
    const parts = hit[1].split(/\s*,\s*/).filter(Boolean);
    const labels = parts.map((p) => q.options.find((o) => norm(o.label) === norm(p))?.label ?? p);
    answers[q.question] = (q.multiSelect ? labels : labels.slice(0, 1)).join(', ');
  });
  return missing.length ? { missing } : { answers };
}

/** Which actions fit which card. */
export function actionFits(ask: AskEvent, action: AnswerAction): boolean {
  if (ask.ask === 'plan')
    return ['approve', 'reject', 'revise', 'discuss', 'split'].includes(action);
  if (ask.ask === 'permission') return action === 'allow' || action === 'deny';
  return action === 'answer';
}

/** The `answer` command for a plan or permission card (questions and split are built by the caller). */
export function answerCommand(
  ask: AskEvent,
  action: Exclude<AnswerAction, 'answer' | 'split'>,
  opts: { message?: string; execModel?: boolean } = {},
): ConversationCommand {
  const base = { type: 'answer' as const, id: ask.id };
  switch (action) {
    case 'approve':
      // Keeps the current model unless the user named the card's suggested one.
      return { ...base, allow: true, ...(ask.exec ? { execModel: opts.execModel === true } : {}) };
    case 'allow':
      return { ...base, allow: true };
    case 'reject':
      return { ...base, allow: false };
    case 'deny':
      return { ...base, allow: false, ...(opts.message ? { message: opts.message } : {}) };
    case 'revise':
      if (!opts.message) throw new Error('say what to change in the plan (message)');
      return { ...base, allow: false, message: opts.message };
    case 'discuss':
      if (!opts.message) throw new Error('say what to talk over (message)');
      return { ...base, allow: false, discuss: true, message: opts.message };
  }
}
