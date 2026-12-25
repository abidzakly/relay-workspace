/** Selected text as a Markdown blockquote (each line prefixed with `> `). */
export function selectionToBlockquote(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  return trimmed
    .split('\n')
    .map((line) => `> ${line}`.trimEnd())
    .join('\n');
}

/** Blockquote of the selection, then the user's message, for what the agent receives. */
export function formatQuoteMessage(quote: string, body: string): string {
  const q = selectionToBlockquote(quote);
  const b = body.trim();
  if (!q) return b;
  if (!b) return q;
  return `${q}\n\n${b}`;
}

/**
 * Leading consecutive `>` lines at the start of a sent user message (for display in the thread). Stops after the quote
 * block; optional blank lines between quote lines are folded into the quote.
 */
export function splitLeadingBlockquote(raw: string): { quote: string | null; body: string } {
  const lines = raw.split('\n');
  let i = 0;
  while (i < lines.length && lines[i]!.trim() === '') i++;
  const quoteLines: string[] = [];
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.startsWith('>')) {
      quoteLines.push(line.replace(/^>\s?/, ''));
      i++;
      continue;
    }
    if (line.trim() === '' && i + 1 < lines.length && lines[i + 1]!.startsWith('>')) {
      quoteLines.push('');
      i++;
      continue;
    }
    break;
  }
  while (i < lines.length && lines[i]!.trim() === '') i++;
  const body = lines.slice(i).join('\n');
  if (quoteLines.length === 0) return { quote: null, body: raw };
  const quote = quoteLines.join('\n').replace(/\n+$/, '');
  return { quote: quote || null, body };
}
