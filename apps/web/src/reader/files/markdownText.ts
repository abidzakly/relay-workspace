import { READER_BODY_MAX } from '@relay/shared';

/** Escapes text so Markdown shows it as written. */
export const escapeMd = (s: string) =>
  s.replace(/([\\`*_[\]<>|])/g, '\\$1').replace(/^(\s*)([#>+-]|\d+\.)(\s)/, '$1\\$2$3');

/** A cell's text inside a Markdown table: one line, pipes escaped. */
export const cellMd = (s: string) => escapeMd(s.replace(/\s*\n\s*/g, ' ').trim());

/** Keeps the text inside the Reader's limit, ending on a whole line, with a note when it was cut. */
export function fitBody(md: string, cutNote: string): string {
  if (md.length <= READER_BODY_MAX) return md;
  const room = READER_BODY_MAX - cutNote.length - 8;
  const cut = md.lastIndexOf('\n', room);
  return `${md.slice(0, cut > 0 ? cut : room)}\n\n> ${cutNote}\n`;
}
