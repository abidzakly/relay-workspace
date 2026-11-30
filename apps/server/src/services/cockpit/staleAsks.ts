import {
  ConversationCommandSchema,
  type ConversationCommand,
  type ConversationEvent,
} from '@relay/shared';

/**
 * A question, plan or permission the agent asked before Relay restarted. The resumed CLI no longer waits for it (its
 * pending `can_use_tool` died with the old process), so the answer is sent as an ordinary message instead.
 */
export type AskEvent = Extract<ConversationEvent, { k: 'ask' }>;
type AnswerCommand = Extract<ConversationCommand, { type: 'answer' }>;
type AskOutcome = Extract<ConversationEvent, { k: 'ask_done' }>['outcome'];

/** The asks still open at the end of a session's event log: an `ask` without its `ask_done`. Pure. */
export function openAsks(events: string): Map<string, AskEvent> {
  const open = new Map<string, AskEvent>();
  for (const line of events.split('\n')) {
    if (!line.includes('"ask')) continue;
    let e: unknown;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof e !== 'object' || e === null) continue;
    const ev = e as Partial<ConversationEvent>;
    if (ev.k === 'ask' && typeof ev.id === 'string') open.set(ev.id, ev as AskEvent);
    else if (ev.k === 'ask_done' && typeof ev.id === 'string') open.delete(ev.id);
  }
  return open;
}

const EARLIER = 'Earlier, before Relay restarted, you';

function prompt(text: string): ConversationCommand {
  return { type: 'prompt', text };
}

/** What a stale ask's answer becomes for the resumed agent, and how its card closes. Pure. */
export function staleReply(
  ask: AskEvent,
  cmd: AnswerCommand,
): { outcome: AskOutcome; commands: ConversationCommand[] } {
  const note = cmd.message?.trim();
  if (ask.ask === 'question') {
    if (!cmd.allow) {
      return {
        outcome: 'denied',
        commands: [prompt(`${EARLIER} asked me a question. I chose not to answer it.`)],
      };
    }
    const lines = ask.questions.map(
      (q) => `- ${q.question}\n  My answer: ${cmd.answers?.[q.question] ?? '(no answer)'}`,
    );
    return {
      outcome: 'answered',
      commands: [
        prompt(`${EARLIER} asked me:\n${lines.join('\n')}\n\nContinue with these answers.`),
      ],
    };
  }
  if (ask.ask === 'plan') {
    if (!cmd.allow) {
      return note
        ? {
            outcome: 'revised',
            commands: [prompt(`${EARLIER} proposed a plan. Change it as follows:\n${note}`)],
          }
        : {
            outcome: 'rejected',
            commands: [
              prompt(
                `${EARLIER} proposed a plan. I reject it. Do not carry it out. Wait for further instructions.`,
              ),
            ],
          };
    }
    const commands: ConversationCommand[] = [{ type: 'mode', mode: 'acceptEdits' }];
    if (cmd.execModel === true && ask.exec) {
      const model = ConversationCommandSchema.safeParse({ type: 'model', model: ask.exec.model });
      if (model.success) commands.push(model.data);
    }
    commands.push(prompt(`${EARLIER} proposed a plan. I approve it. Carry it out now.`));
    return { outcome: 'approved', commands };
  }
  const what = ask.detail ? `${ask.summary} (${ask.detail})` : ask.summary;
  return cmd.allow
    ? {
        outcome: 'allowed',
        commands: [prompt(`${EARLIER} asked for permission: ${what}. Go ahead.`)],
      }
    : {
        outcome: 'denied',
        commands: [
          prompt(`${EARLIER} asked for permission: ${what}. ${note || 'I decline. Do not do it.'}`),
        ],
      };
}
