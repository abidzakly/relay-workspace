import type { ConversationEvent } from './cockpit';

/**
 * A question card's round as plain text: every question with its numbered options and the answer given. The answered
 * log, its Copy buttons, the handoff brief and the answers sent to a block-question agent all use it, so an answer like
 * "option 2 and 3" stays readable wherever it ends up.
 */

export type AskQuestion = Extract<ConversationEvent, { k: 'ask' }>['questions'][number];

/** One answered round: the card's questions and the answers by question text. */
export interface AskRound {
  questions: readonly AskQuestion[];
  answers: Readonly<Record<string, string>>;
}

const SEP = ', ';

/** Removes `label` from `rest` where it stands as a whole `, `-separated part; null when it is not there. */
function takePart(rest: string, label: string): string | null {
  let from = 0;
  for (;;) {
    const i = rest.indexOf(label, from);
    if (i < 0) return null;
    const end = i + label.length;
    const startOk = i === 0 || rest.slice(i - SEP.length, i) === SEP;
    const endOk = end === rest.length || rest.slice(end, end + SEP.length) === SEP;
    if (startOk && endOk) {
      if (end < rest.length) return rest.slice(0, i) + rest.slice(end + SEP.length);
      return i === 0 ? '' : rest.slice(0, i - SEP.length);
    }
    from = i + 1;
  }
}

/**
 * Which options an answer picked (0-based, in option order) and what is left of it: the user's own text. Answers are
 * the picked labels joined with `, `; longer labels are matched first, so a label holding a comma still matches.
 */
export function splitAnswer(
  q: Pick<AskQuestion, 'options'>,
  answer: string | undefined,
): { chosen: number[]; own: string | null } {
  let rest = (answer ?? '').trim();
  const chosen: number[] = [];
  const order = q.options
    .map((o, i) => ({ label: o.label, i }))
    .sort((a, b) => b.label.length - a.label.length);
  for (const { label, i } of order) {
    if (!rest) break;
    const next = takePart(rest, label);
    if (next === null) continue;
    chosen.push(i);
    rest = next;
  }
  chosen.sort((a, b) => a - b);
  rest = rest.trim();
  return { chosen, own: rest || null };
}

/** Whether to tag an option as recommended: the agent marked it and its label doesn't already say so. */
export function showsRecommended(o: { label: string; recommended?: boolean }): boolean {
  return !!o.recommended && !/recommended/i.test(o.label);
}

/** One round as plain text: each question, its numbered options (chosen ones marked), and the answer. */
export function formatAskRound(round: AskRound): string {
  return round.questions
    .map((q) => {
      const { chosen, own } = splitAnswer(q, round.answers[q.question]);
      const options = q.options.map((o, i) => {
        const desc = o.description ? ` — ${o.description}` : '';
        const rec = showsRecommended(o) ? ' (recommended)' : '';
        const mark = chosen.includes(i) ? ' [chosen]' : '';
        return `  ${i + 1}. ${o.label}${desc}${rec}${mark}`;
      });
      const picked = chosen.map((i) => `${i + 1}. ${q.options[i]!.label}`).join('; ');
      const answer = [picked, own ? `own answer: ${own}` : ''].filter(Boolean).join('; ');
      return [q.question, ...options, `  Answer: ${answer || '(no answer)'}`].join('\n');
    })
    .join('\n\n');
}

/** Several rounds, oldest first, each headed `Round N`. */
export function formatAskRounds(rounds: readonly AskRound[]): string {
  return rounds.map((r, i) => `Round ${i + 1}\n${formatAskRound(r)}`).join('\n\n');
}

/** The answered question rounds of a session's event log (ndjson), oldest first. */
export function askRoundsOf(events: string): AskRound[] {
  const asks = new Map<string, AskRound['questions']>();
  const rounds: AskRound[] = [];
  for (const line of events.split('\n')) {
    if (!line.startsWith('{') || !line.includes('"ask')) continue;
    let e: ConversationEvent;
    try {
      e = JSON.parse(line) as ConversationEvent;
    } catch {
      continue;
    }
    if (e.k === 'ask' && e.ask === 'question' && Array.isArray(e.questions)) {
      asks.set(e.id, e.questions);
    } else if (e.k === 'ask_done' && e.outcome === 'answered' && e.answers) {
      const questions = asks.get(e.id);
      if (questions) rounds.push({ questions, answers: e.answers });
    }
  }
  return rounds;
}

/** The rounds as text within `max` characters, dropping the oldest first; '' when there are none. */
export function formatAskRoundsCapped(rounds: readonly AskRound[], max: number): string {
  const parts = rounds.map((r, i) => `Round ${i + 1}\n${formatAskRound(r)}`);
  let total = 0;
  let from = parts.length;
  while (from > 0 && total + parts[from - 1]!.length + 2 <= max) total += parts[--from]!.length + 2;
  if (from === parts.length && parts.length > 0) return parts.at(-1)!.slice(0, max);
  const kept = parts.slice(from).join('\n\n');
  return from > 0 ? `(${from} earlier round(s) left out)\n\n${kept}` : kept;
}
