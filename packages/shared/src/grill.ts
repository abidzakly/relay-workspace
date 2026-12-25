import { relayQuestionsInstruction } from './relayQuestions';

/**
 * "Grill me": the interview the agent runs before it plans, adapted from the `grilling` skill in mattpocock/skills
 * (MIT, https://github.com/mattpocock/skills). Embedded as text so it works for every agent kind, with no skill
 * installed. Used by "Fix all threads" on an MR and by the Cockpit composer's "Grill me" mode.
 */
export function grillProtocol(o: {
  /** What the interview is about, e.g. "the threads that need a decision". */
  about: string;
  /** When the interview is over, e.g. "every thread's decision visited". */
  done: string;
}): string {
  return `Grill me before you plan. Interview me relentlessly about ${o.about}, until we reach a shared understanding. Map them as a design tree: every decision branches into the decisions that hang off it.
- Work the tree in rounds. The frontier is every decision whose prerequisites are already settled. Ask the whole frontier in one round, then wait for my answers before the next round.
- Ask every question as choices I can click, never as a written list for me to answer by hand:
  - Number the questions across all rounds (Q1, Q2, …) and start each with its number and a short title. Make each question stand on its own: I may see only the card, not your message.
  - Give 2 to 4 options, each with a short description. Put your recommended answer first and mark it as recommended. I can always write my own answer instead.
  - If you have a tool that asks me questions with options (AskUserQuestion), use it, and add " (Recommended)" to the label of your recommended option. It takes at most 4 questions per call: ask a bigger round in several calls, one after another.
  - Otherwise, ${relayQuestionsInstruction()}
- Before the questions, write only a short summary of the facts you found. Do not also write the questions out as text, and never point to questions that are not in front of me.
- A question that depends on another question still open in this round belongs to a later round.
- Finding facts is your job, never mine: read the code, the diff and the history yourself. Do not ask me anything you can look up. The decisions are mine: put each one to me and wait.
- You are done when the frontier is empty: ${o.done}, nothing silently assumed. Then ask me, the same way, to confirm we share the same understanding. Do not plan or act until I do.`;
}

const GRILL_OPEN = '[Relay grill]';
const GRILL_CLOSE = '[/Relay grill]';

/**
 * A composer message in "Grill me" mode: the interview rules first, between markers, then the user's own text. The
 * markers let the transcript (rebuilt from events on reload) show only what the user wrote.
 */
export function withGrill(text: string): string {
  const protocol = grillProtocol({
    about: 'the decisions this task needs from me',
    done: 'every decision of the task visited',
  });
  return `${GRILL_OPEN}\n${protocol}\n${GRILL_CLOSE}\n\n${text}`;
}

/** Whether a user message was sent in "Grill me" mode, and the text the user wrote (rules taken out). */
export function grillOf(text: string): { grill: boolean; text: string } {
  const t = text.trimStart();
  if (!t.startsWith(GRILL_OPEN)) return { grill: false, text };
  const end = t.indexOf(GRILL_CLOSE);
  if (end < 0) return { grill: false, text };
  return { grill: true, text: t.slice(end + GRILL_CLOSE.length).trim() };
}
