import { parseRelayActions, type RelayAction } from '@relay/shared';

/**
 * What Jarvis can see of a chat beyond its cards: the buttons the agent suggested at the end of its last reply, and a
 * change Chat mode refused. Pure helpers over the chat's event log; `RelayAgentTools` does the sending.
 */

const clip = (s: string | null | undefined, n: number): string => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export interface ChatState {
  /** The agent's reply since the user's last message, without the actions block. */
  reply: string;
  actions: RelayAction[];
  /** Chat mode refused a change; null after the mode changes or the user's next message. */
  blocked: { tool: string; summary: string } | null;
  /** The mode the chat is in, when the log says. */
  mode: string | null;
  /** The log's last user message has no finished turn after it yet (the agent is still on it). */
  turnOpen: boolean;
}

export function chatState(log: string): ChatState {
  let texts: string[] = [];
  let blocked: ChatState['blocked'] = null;
  let mode: string | null = null;
  let turnOpen = false;
  for (const line of log.split('\n')) {
    if (!line.startsWith('{')) continue;
    let e: { k?: string; text?: string; tool?: string; summary?: string; mode?: string };
    try {
      e = JSON.parse(line) as typeof e;
    } catch {
      continue;
    }
    if (e.k === 'user') {
      texts = [];
      blocked = null;
      turnOpen = true;
    } else if (e.k === 'turn') turnOpen = false;
    else if (e.k === 'text' && e.text) texts.push(e.text);
    else if (e.k === 'refused' && e.tool) blocked = { tool: e.tool, summary: e.summary ?? '' };
    else if (e.k === 'mode' && e.mode) {
      mode = e.mode;
      blocked = null;
    }
  }
  const { actions, rest } = parseRelayActions(texts.join('\n\n'));
  return { reply: rest, actions, blocked, mode, turnOpen };
}

/** One action in words a person can follow: no routes, no JSON. */
export function spokenAction(a: RelayAction, n: number) {
  const what =
    a.kind === 'reply'
      ? `send "${clip(a.text, 160)}" to the chat`
      : a.kind === 'run'
        ? `run the command ${clip(a.command, 120)}`
        : a.kind === 'page'
          ? `open the page ${a.path}`
          : a.kind === 'link'
            ? `open the link ${a.url}`
            : a.kind === 'file'
              ? `open the file ${a.path}`
              : 'a Test Bench step the user clicks themselves';
  return { n, kind: a.kind, label: a.label, what };
}

/** The action the user meant: its number, else a label that matches loosely. */
export function pickAction(
  actions: RelayAction[],
  n: number | null,
  label: string | null,
): RelayAction | { error: string } {
  if (!actions.length) return { error: 'That chat has no suggested actions.' };
  if (n !== null) {
    return actions[n - 1] ?? { error: `There is no action number ${n}.` };
  }
  const want = (label ?? '').toLowerCase().trim();
  if (!want) return { error: 'n or label is required.' };
  const hits = actions.filter(
    (a) => a.label.toLowerCase().includes(want) || want.includes(a.label.toLowerCase()),
  );
  if (hits.length === 1) return hits[0]!;
  return {
    error: hits.length
      ? `Several actions fit: ${hits.map((h) => `"${h.label}"`).join(', ')}. Ask which one.`
      : `No action is called "${label}". They are: ${actions.map((a) => `"${a.label}"`).join(', ')}.`,
  };
}
