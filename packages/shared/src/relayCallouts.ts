/**
 * Callouts in a chat reply: `> [!KIND]` blockquotes that Relay shows as coloured boxes, so the points a user must not
 * miss stand out in a long reply (and feed the chat's key points). The web renders them in `lib/markdown.ts`.
 */
export const RELAY_CALLOUT_KINDS = [
  'DECISION',
  'IMPORTANT',
  'WARNING',
  'ACTION',
  'RESULT',
] as const;
export type RelayCalloutKind = (typeof RELAY_CALLOUT_KINDS)[number];

/** How to write a callout, for a prompt. */
export function relayCalloutsInstruction(): string {
  return `Callouts (Relay): mark the few points I must not miss as a callout, a blockquote whose first line is the kind in brackets, optionally followed by a short title; Relay shows it as a coloured box. Kinds: [!DECISION] a choice that was made or that I approved; [!IMPORTANT] a fact that changes what I do next; [!WARNING] a risk, a breaking change or something that can go wrong; [!ACTION] something only I can do or answer; [!RESULT] the outcome of the work (what changed, what was found, a root cause). Use at most 3 in a reply, only where missing it would cost me, and none in short or routine replies. Keep each one short and keep the rest of the reply as plain prose. Example:
> [!RESULT] Root cause found
> The token refresh ran before the clock sync, so every request after midnight got a 401.`;
}
