import {
  formatAskRound,
  parseRelayQuestions,
  type ConversationCommand,
  type ConversationEvent,
} from '@relay/shared';
import { discussNote } from './discuss';

type AskEvent = Extract<ConversationEvent, { k: 'ask' }>;
type AnswerCommand = Extract<ConversationCommand, { type: 'answer' }>;

/** The `tool` of a card made from a ` ```relay-questions ` block: the Cockpit offers Dismiss on it. */
export const BLOCK_QUESTIONS_TOOL = 'relay-questions';

/** The message that carries a card's answers to the agent. Pure. */
export function answersPrompt(ask: AskEvent, answers: Record<string, string>): string {
  const round = formatAskRound({ questions: ask.questions, answers });
  return `My answers to your questions (options numbered as you gave them, my picks marked [chosen]):\n\n${round}\n\nContinue with these answers.`;
}

/**
 * Questions with choices for an agent that runs headless, one process per turn (Codex, Cursor, Antigravity): it ends
 * its turn with a ` ```relay-questions ` block, and this turns the block into a question card. The answer goes back as
 * the next message (the turn is long over). A card stays open until it is answered or dismissed, also across other
 * messages, and keeps the session at "Needs you" while it is open.
 *
 * The adapter feeds every event it emits to `see`, calls `turnDone` once a turn ended well, and tries `answer` before
 * its own asks.
 */
export class BlockQuestions {
  private text = '';
  private count = 0;
  private readonly open = new Map<string, AskEvent>();

  constructor(
    private readonly engine: string,
    private readonly emit: (e: ConversationEvent) => void,
  ) {}

  /** One emitted event: collects the turn's text. A turn that did not end well drops it. */
  see(e: ConversationEvent): void {
    if (e.k === 'text') this.text += `${this.text ? '\n\n' : ''}${e.text}`;
    else if (e.k === 'text_delta') this.text += e.text;
    else if (e.k === 'turn' && e.outcome !== 'done') this.text = '';
  }

  /** The turn ended well: its block, if any, becomes a card. True when it did (the turn is then not a plan). */
  turnDone(): boolean {
    const { questions } = parseRelayQuestions(this.text);
    this.text = '';
    if (questions.length === 0) return false;
    const ask: AskEvent = {
      k: 'ask',
      id: `${this.engine}-questions-${++this.count}`,
      ask: 'question',
      tool: BLOCK_QUESTIONS_TOOL,
      summary: 'The agent has a question',
      detail: null,
      plan: null,
      questions,
      canRemember: false,
    };
    this.open.set(ask.id, ask);
    this.emit(ask);
    return true;
  }

  /** A card is waiting for the user. */
  get pending(): boolean {
    return this.open.size > 0;
  }

  /**
   * An answer to one of these cards: closes it and gives the message for the agent (null: nothing to send). Undefined
   * when the id is not one of these cards.
   */
  answer(cmd: AnswerCommand): string | null | undefined {
    const ask = this.open.get(cmd.id);
    if (!ask) return undefined;
    this.open.delete(cmd.id);
    if (cmd.allow) {
      const answers = cmd.answers ?? {};
      this.emit({ k: 'ask_done', id: cmd.id, outcome: 'answered', answers });
      return answersPrompt(ask, answers);
    }
    const note = cmd.message?.trim();
    if (cmd.discuss && note) {
      this.emit({ k: 'ask_done', id: cmd.id, outcome: 'discussed' });
      return discussNote('question', note);
    }
    this.emit({ k: 'ask_done', id: cmd.id, outcome: 'cancelled' });
    return cmd.dismiss || !note ? null : note;
  }
}
