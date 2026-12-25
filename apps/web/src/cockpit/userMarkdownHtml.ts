import { renderMarkdown } from '@/lib/markdown';
import { splitMentions } from '@/components/mention/mentionParse';
import { prettyJsonBlocks } from '@/components/richComposer/jsonBlocks';

/**
 * A sent chat message as markdown HTML, with every mention (`@path`, `!12`, `@notion:x`, a mark `@red-1`, …) left as an
 * empty `<span data-mention-slot="i">` for `UserMarkdown` to fill with its chip. Mentions inside code (fenced or
 * inline) stay literal text, as the agent read them. Raw HTML the user typed shows as text.
 */

/** Private-use characters that wrap a slot number while the text goes through marked. */
const OPEN = '\uE000';
const CLOSE = '\uE001';
const SLOT = /\uE000(\d+)\uE001/g;

/** Where the fenced code blocks and inline code spans of `text` are, as [start, end) offsets. */
export function codeRanges(text: string): [number, number][] {
  const out: [number, number][] = [];
  let open: { ch: string; len: number; at: number } | null = null;
  let at = 0;
  let prose = 0;
  const inline = (from: number, to: number) => {
    const part = text.slice(from, to);
    for (const m of part.matchAll(/(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g))
      out.push([from + m.index, from + m.index + m[0].length]);
  };
  for (const line of text.split('\n')) {
    const end = at + line.length;
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (!open && f) {
      inline(prose, at);
      open = { ch: f[1]![0]!, len: f[1]!.length, at };
    } else if (
      open &&
      f &&
      f[1]![0] === open.ch &&
      f[1]!.length >= open.len &&
      !/\S/.test(line.slice(f[0].length))
    ) {
      out.push([open.at, end]);
      open = null;
      prose = end;
    }
    at = end + 1;
  }
  if (open) out.push([open.at, text.length]);
  else inline(prose, text.length);
  return out.sort((a, b) => a[0] - b[0]);
}

const inside = (ranges: readonly [number, number][], from: number, to: number) =>
  ranges.some(([s, e]) => from >= s && to <= e);

export interface UserMarkdown {
  html: string;
  /** Each slot's mention token, by slot number. */
  tokens: string[];
}

export function renderUserMarkdown(raw: string, marks?: ReadonlySet<string>): UserMarkdown {
  // JSON was sent minified: it reads indented, as it was written.
  const text = prettyJsonBlocks(raw.replace(/[\uE000\uE001]/g, ''));
  const ranges = codeRanges(text);
  const tokens: string[] = [];
  let src = '';
  let pos = 0;
  for (const p of splitMentions(text, marks)) {
    const piece = 'text' in p ? p.text : p.raw;
    if ('text' in p || inside(ranges, pos, pos + piece.length)) src += piece;
    else {
      src += `${OPEN}${tokens.length}${CLOSE}`;
      tokens.push(p.raw);
    }
    pos += piece.length;
  }
  const html = renderMarkdown(src, { literalHtml: true });
  // Slots only in text, never inside a tag's attributes.
  const filled = html
    .split(/(<[^>]*>)/)
    .map((part) =>
      part.startsWith('<')
        ? part.replace(/[\uE000\uE001]/g, '')
        : part.replace(SLOT, (_, i: string) => `<span data-mention-slot="${i}"></span>`),
    )
    .join('');
  return { html: filled, tokens };
}
