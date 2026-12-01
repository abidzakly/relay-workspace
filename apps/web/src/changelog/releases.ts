import { marked, type Tokens } from 'marked';
import type { Lang } from '@/store/ui';

/**
 * The release notes that ship with this build: `notes/<version>.<lang>.md`, read at build time, so the changelog works
 * offline and needs no GitHub token. Each file is a frontmatter block (`version`, `date`, `headline`, optional
 * `edition`) over the GitHub release body. A release with no Indonesian file shows its English one.
 */
const FILES = import.meta.glob<string>('./notes/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});

export interface ReleaseItem {
  /** The bold lead of a bullet (`**Lead:** body`), or null for a bullet without one. */
  lead: string | null;
  /** The rest of the bullet, Markdown. */
  body: string;
  /** Lowercase plain text of lead and body, for search. */
  text: string;
}

/** The fixed areas the changelog filters by. Section headings vary per release; each maps to one of these, or none. */
export const AREAS = [
  'cockpit',
  'board',
  'review',
  'ai',
  'testBench',
  'release',
  'planning',
  'setup',
  'interface',
  'changelog',
] as const;
export type AreaId = (typeof AREAS)[number];

/** First match wins: "Planning, release, and KPI" is planning, "MR, review, and Cockpit" is the Cockpit. */
const AREA_RULES: [AreaId, RegExp][] = [
  ['changelog', /changelog/i],
  ['cockpit', /cockpit/i],
  ['planning', /planning|perencanaan|kpi|meeting|calendar|kalender|attendance|absensi|sprint/i],
  ['board', /board|bulk start/i],
  ['testBench', /test bench/i],
  ['review', /review|merge request|\bmr\b|branch/i],
  ['ai', /\bai\b|engine|mesin/i],
  ['release', /release|rilis|build|promote|pipeline/i],
  ['setup', /setup|connection|koneksi|\bdata\b|safe by default|aman sejak/i],
  ['interface', /interface|tampilan|reader|\bui\b|windows|leaderboard/i],
];

export function areaOf(title: string): AreaId | null {
  return AREA_RULES.find(([, re]) => re.test(title))?.[0] ?? null;
}

export interface ReleaseSection {
  title: string;
  /** The fixed area this heading belongs to; null for "New", "Fixes" and the like. */
  area: AreaId | null;
  /** Fixes sections count as fixes; every other section with bullets counts as new. */
  kind: 'new' | 'fix';
  items: ReleaseItem[];
  /** Paragraphs and code in the section that are not bullets, Markdown. */
  extra: string;
}

export interface Release {
  version: string;
  date: string;
  headline: string;
  edition: string | null;
  /** Text before the first section, Markdown. */
  intro: string;
  sections: ReleaseSection[];
  /** The `## Update` section: its command and any notes under it. */
  update: { command: string | null; notes: string } | null;
  counts: { new: number; fix: number; areas: number };
}

export interface SemVer {
  major: number;
  minor: number;
  patch: number;
}

/** `v0.7.0`, `0.7.0` or `v0.7.0-3-gabc1234` → its release numbers; anything else → null. */
export function parseVersion(v: string | null | undefined): SemVer | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(v ?? '');
  return m ? { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) } : null;
}

/** Newer first: > 0 when `a` is newer than `b`. Unparseable versions sort last. */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return x ? 1 : y ? -1 : 0;
  return x.major - y.major || x.minor - y.minor || x.patch - y.patch;
}

/** `v0.7.0-3-gabc1234` → 3 (commits after the tag); a plain tag → 0. */
export function commitsAfterTag(v: string): number {
  const m = /-(\d+)-g[0-9a-f]+$/.exec(v);
  return m ? Number(m[1]) : 0;
}

const UPDATE_TITLE = /^(update|cara memperbarui)$/i;
const FIX_TITLE = /\b(fix|fixes|perbaikan)\b/i;

function frontmatter(raw: string): { meta: Record<string, string>; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(raw);
  if (!m) return { meta: {}, body: raw };
  const meta: Record<string, string> = {};
  for (const line of (m[1] ?? '').split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { meta, body: raw.slice(m[0].length) };
}

const plain = (md: string) =>
  md
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/** One bullet's raw Markdown, without its marker, nested lines dedented. */
function bulletSource(item: Tokens.ListItem): string {
  const lines = item.raw.replace(/\s+$/, '').split('\n');
  lines[0] = (lines[0] ?? '').replace(/^\s*[-*+]\s+/, '');
  return lines.map((l, i) => (i === 0 ? l : l.replace(/^ {2}/, ''))).join('\n');
}

function toItem(item: Tokens.ListItem): ReleaseItem {
  const src = bulletSource(item);
  // A lead is `**Lead:** body`, `**Lead**: body` or `**A whole sentence.** body`. Bold that runs on into the
  // sentence (`**Hermes Agent** engine, with…`) is emphasis, not a lead.
  const m = /^\*\*(.+?)\*\*(\s*:)?\s*/.exec(src);
  const bold = m?.[1]?.trim() ?? '';
  const isLead = Boolean(m && (m[2] || /[:.!?]$/.test(bold)));
  const lead = isLead ? bold.replace(/:$/, '').trim() : null;
  const rest = isLead && m ? src.slice(m[0].length) : src;
  const colon = isLead && (m?.[2] || bold.endsWith(':'));
  // Split at a colon, the body reads as its own sentence: start it with a capital.
  const body = colon ? rest.replace(/^\p{Ll}/u, (c) => c.toUpperCase()) : rest;
  return { lead, body, text: plain(`${lead ?? ''} ${body}`) };
}

export function parseRelease(raw: string): Release {
  const { meta, body } = frontmatter(raw);
  const tokens = marked.lexer(body);
  let intro = '';
  const sections: ReleaseSection[] = [];
  let update: Release['update'] = null;
  let current: ReleaseSection | null = null;
  let inUpdate = false;

  for (const tok of tokens) {
    if (tok.type === 'heading' && tok.depth <= 2) {
      inUpdate = UPDATE_TITLE.test(tok.text.trim());
      if (inUpdate) {
        update = { command: null, notes: '' };
        current = null;
      } else {
        const kind = FIX_TITLE.test(tok.text) ? 'fix' : 'new';
        current = {
          title: tok.text.trim(),
          area: kind === 'fix' ? null : areaOf(tok.text),
          kind,
          items: [],
          extra: '',
        };
        sections.push(current);
      }
      continue;
    }
    if (inUpdate && update) {
      if (tok.type === 'code' && update.command === null) update.command = tok.text.trim();
      else update.notes += tok.raw;
      continue;
    }
    if (!current) {
      intro += tok.raw;
      continue;
    }
    if (tok.type === 'list') current.items.push(...tok.items.map(toItem));
    else current.extra += tok.raw;
  }

  const withItems = sections.filter((s) => s.items.length > 0);
  return {
    version: meta.version ?? '',
    date: meta.date ?? '',
    headline: meta.headline ?? '',
    edition: meta.edition ?? null,
    intro: intro.trim(),
    sections,
    update: update
      ? { command: (update as { command: string | null }).command, notes: update.notes.trim() }
      : null,
    counts: {
      new: withItems.filter((s) => s.kind === 'new').reduce((n, s) => n + s.items.length, 0),
      fix: withItems.filter((s) => s.kind === 'fix').reduce((n, s) => n + s.items.length, 0),
      areas: withItems.filter((s) => s.kind === 'new').length,
    },
  };
}

function load(): Record<Lang, Release[]> {
  const byVersion = new Map<string, Partial<Record<Lang, string>>>();
  for (const [path, raw] of Object.entries(FILES)) {
    const m = /\/(v[^/]+)\.(en|id)\.md$/.exec(path);
    const [, version, lang] = m ?? [];
    if (!version || !lang) continue;
    const entry = byVersion.get(version) ?? {};
    entry[lang as Lang] = raw;
    byVersion.set(version, entry);
  }
  const versions = [...byVersion.keys()].sort((a, b) => compareVersions(b, a));
  const pick = (lang: Lang) =>
    versions.flatMap((v) => {
      const files = byVersion.get(v)!;
      const raw = files[lang] ?? files.en;
      return raw ? [parseRelease(raw)] : [];
    });
  return { en: pick('en'), id: pick('id') };
}

const RELEASES = load();

/** Every release in this build, newest first, in the UI language. */
export function releases(lang: Lang): Release[] {
  return RELEASES[lang];
}

/** The newest release this build carries notes for. Notes ship with the code, so this build has all of it. */
export const LATEST_VERSION: string | null = RELEASES.en[0]?.version ?? null;
