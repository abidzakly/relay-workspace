import { VOICE_PAGES, type VoicePage } from '@relay/shared';

/**
 * A plain "open <page>" command, understood in the browser so the page opens at once without asking the model:
 * "buka overview", "tolong buka halaman board dong", "open the MR inbox". Anything more (an MR number, a repo, a
 * question) is not matched and goes to Jarvis, whose `open_page` tool handles it.
 */

export interface PageIntent {
  page: VoicePage;
  lang: 'id' | 'en';
}

// Longest first, so "go to" wins over "go" and "bukakan" over "buka".
const VERBS: readonly { words: string; lang: 'id' | 'en' }[] = [
  { words: 'navigate to', lang: 'en' },
  { words: 'take me to', lang: 'en' },
  { words: 'show me', lang: 'en' },
  { words: 'go to', lang: 'en' },
  { words: 'open', lang: 'en' },
  { words: 'show', lang: 'en' },
  { words: 'pergi ke', lang: 'id' },
  { words: 'pindah ke', lang: 'id' },
  { words: 'tampilkan', lang: 'id' },
  { words: 'bukakan', lang: 'id' },
  { words: 'bukain', lang: 'id' },
  { words: 'buka', lang: 'id' },
  { words: 'ke', lang: 'id' },
];

const FILLER =
  /\b(tolong|coba|dong|deh|ya|yuk|please|can you|could you|jarvis|hey|halaman|page|the|my|menu|layar|screen|tab)\b/g;

const clean = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function matchPageIntent(text: string): PageIntent | null {
  let rest = clean(text).replace(FILLER, ' ').replace(/\s+/g, ' ').trim();
  const verb = VERBS.find((v) => rest === v.words || rest.startsWith(`${v.words} `));
  if (!verb) return null;
  rest = rest
    .slice(verb.words.length)
    .trim()
    .replace(/(\S)nya$/, '$1');
  if (!rest) return null;
  const page = VOICE_PAGES.find((p) => p.words.includes(rest));
  return page ? { page, lang: verb.lang } : null;
}
