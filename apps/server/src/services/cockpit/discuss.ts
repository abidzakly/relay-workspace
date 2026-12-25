/**
 * What the agent reads when the user picks "Chat about this" on an open question or plan: the ask closes, the user's
 * message goes along, and the agent is told to talk it over and ask again later rather than guess an answer.
 */
export function discussNote(kind: 'question' | 'plan' | 'permission', text: string): string {
  const said = text.trim();
  if (kind === 'plan') {
    return [
      'The user wants to discuss this plan before approving it. Their message:',
      '',
      said,
      '',
      'Answer them in the chat. Do not start the work and do not rewrite the plan yet. When the discussion is settled, present the plan again for approval.',
    ].join('\n');
  }
  return [
    'The user wants to talk this question over before choosing an answer. Their message:',
    '',
    said,
    '',
    'Reply to them in the chat. Do not assume an answer. When they are ready, ask the question again.',
  ].join('\n');
}
