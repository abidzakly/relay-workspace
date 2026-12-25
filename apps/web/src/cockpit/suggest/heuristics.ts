import type { AiGeneratedBy } from '@relay/shared';
import type { ComposerMode } from '@/lib/chatApi';

/**
 * Suggestions shown over a chat's composer, decided in the browser by rules (nothing sent). From the draft: a big task
 * suggests Plan first, a vague one Grill me; a change asked for in Chat (read-only) suggests Allow everything; a small
 * question suggests Chat; a full context a new session; a long paste a file; an MR link its threads. From the session:
 * a change Chat mode refused, or an agent reply that offers one, suggests Allow everything (and go ahead); a reply
 * proposing big work in Allow everything suggests Plan first, one asking several questions Grill me. At most one at a
 * time, in that order of weight: attach, refused, MR threads, fresh session, draft mode, reply. When the rules see
 * something but cannot decide, `draftUnsure` / `replyUnsure` say so (the opt-in AI check takes it from there).
 */

export type SuggestionKind =
  'attach' | 'refused' | 'mrThreads' | 'fresh' | 'allow' | 'offer' | 'grill' | 'plan' | 'chat';

export interface Suggestion {
  kind: SuggestionKind;
  /** `mrThreads`: the MR link. */
  url?: string;
  /** Dismissing it hides this one (the same kind for the same link or paste) until the draft is sent. */
  key: string;
  /** The AI check's pick: the agent and model that made it. */
  by?: AiGeneratedBy;
}

export interface SuggestInput {
  text: string;
  mode: ComposerMode;
  /** The context window's fill in %, null when unknown. */
  contextPct: number | null;
  /** No message was sent in this chat yet. */
  first: boolean;
  /** Lines of the long paste still in the draft (0: none). */
  pastedLines: number;
  /** The session can move on to a new one now (an open session, not mid-turn, nothing to decide). */
  canContinueFresh: boolean;
  /** Chat mode refused a change the agent tried (the doc's latest, until the mode changes or the next prompt). */
  refused?: { tool: string; summary: string } | null;
  /** The agent's last reply, once its turn has ended and nothing waits on the user. */
  reply?: { text: string; turn: number; toolsRan: boolean } | null;
  /** The opt-in AI check's pick for this draft or reply (only asked when the rules were unsure). */
  /** `by`: the agent and model that made the pick, when the server named them. */
  ai?: { mode: ComposerMode; source: 'draft' | 'reply'; key: string; by?: AiGeneratedBy } | null;
}

export const ATTACH_MIN_LINES = 200;
export const FRESH_MIN_PCT = 80;

const MR_URL = /https?:\/\/[^\s<>"')]+\/-\/merge_requests\/\d{1,9}\b/i;
const FIGMA_URL = /https?:\/\/[^\s<>"')]*figma\.com\//i;

/** Work that usually spans files and decisions (English and Indonesian). */
const BIG_WORK =
  /\b(implement|build|create|add (?:a |an |the )?(?:new )?(?:feature|page|screen|flow|module|endpoint)|refactor|redesign|re-?architect|migrat\w*|rewrite|integrat\w*|overhaul|set ?up|new feature|feature|introduce|support for|buat(?:kan)?|bikin(?:in)?|tambah(?:kan)? (?:fitur|halaman|endpoint|modul)|implementasi(?:kan)?|rombak|migrasi(?:kan)?|integrasi(?:kan)?|fitur baru)\b/i;
/** Decisions left open: the agent should ask before it plans. */
const OPEN_DECISION =
  /\b(should (?:we|i|it)|which (?:one|way|is better)|whether|or not|options?|trade-?offs?|pros and cons|recommend\w*|best (?:way|approach|practice)|not sure|open to|suggestions?|ideas?|sebaiknya|enaknya|gimana|bagaimana|apakah|pilih(?:an)?|opsi|rekomendasi|saran|terbuka|belum yakin|ide)\b/gi;
/** Something concrete to act on: a path, a symbol in backticks, a line. */
const CONCRETE = /(?:[\w.-]+\/)+[\w.-]+\.\w{1,6}\b|`[^`\n]+`|\bline \d+\b|:\d+\b/g;
/** Asks for a change to be made (English and Indonesian). */
const CHANGE =
  /\b(fix|change|update|edit|rename|delete|remove|add|apply|commit|push|create|write|implement|refactor|install|bump|replace|move|merge|deploy|perbaiki|ubah|ganti|hapus|tambah(?:kan)?|terapkan|buat(?:kan)?|bikin(?:in)?|pasang|rapikan|pindahkan)\b/i;
/** The agent offers to make a change (English and Indonesian). */
const OFFER =
  /\b(want me to|shall i|should i (?:go ahead|apply|make|fix|change|update|implement)|would you like me to|do you want me to|i can (?:apply|make|fix|change|update|implement|add|edit|write)|let me know if you(?:'d| would)? (?:like|want) me to|mau saya|perlu saya|boleh saya|saya bisa (?:ubah|perbaiki|terapkan|tambahkan|buat|bikin))\b/i;
/** The agent proposes work it has not done yet. */
const PROPOSAL =
  /\b(i(?:'ll| will| would| propose| suggest| plan to)|here(?:'s| is) (?:the|my|a) (?:plan|approach)|steps?:|saya akan|rencananya|langkah(?:nya|-langkah)?)\b/i;
const QUESTION_START =
  /^(what|why|how|where|when|who|is|are|does|do|can|could|apa|kenapa|mengapa|di ?mana|kapan|siapa|gimana|bagaimana|bisa)\b/i;

const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
const count = (t: string, re: RegExp) => (t.match(re) ?? []).length;

/** How the draft reads, for the mode suggestions. Pure; exported for tests. */
export function readDraft(text: string) {
  const t = text.trim();
  const lines = t.split('\n').filter((l) => l.trim());
  const bullets = lines.filter((l) => /^\s*(?:[-*•]|\d+[.)])\s+/.test(l)).length;
  const n = words(t);
  const bigWork = BIG_WORK.test(t);
  const open = count(t, OPEN_DECISION) + count(t, /\?/g);
  const concrete = count(t, CONCRETE);
  const big = n >= 60 || bullets >= 3 || (bigWork && n >= 20);
  // Vague: open questions, or a large ask with nothing concrete to hold on to.
  const vague = open >= 2 || (concrete === 0 && n >= 40 && bigWork);
  const simple =
    n > 0 &&
    n <= 20 &&
    lines.length <= 1 &&
    !bigWork &&
    (t.endsWith('?') || QUESTION_START.test(t));
  return { words: n, lines: lines.length, bullets, bigWork, open, concrete, big, vague, simple };
}

/** A draft that asks for a change, not about one ("fix the typo", not "how do I fix it?"). */
const asksChange = (t: string, d: ReturnType<typeof readDraft>) =>
  CHANGE.test(t) && !d.simple && !t.endsWith('?') && !QUESTION_START.test(t);

/** A go-ahead for what the agent proposed (English and Indonesian). */
const GO_AHEAD =
  /\b(go ahead|proceed|do it|make (?:that|the|these|those) changes?|lanjut(?:kan)?|kerjakan|eksekusi|gas)\b/i;

/** Text that asks for a change (a suggested reply without the agent's own mode flag). Exported for the actions box. */
export function asksForChange(text: string): boolean {
  const t = text.trim();
  return GO_AHEAD.test(t) || asksChange(t, readDraft(t));
}

/** The mode suggestion for the draft alone, or null. */
function fromDraft(t: string, i: SuggestInput): Suggestion | null {
  // A Figma link has its own card; very short drafts say too little.
  if (t.length < 12 || FIGMA_URL.test(t)) return null;
  const d = readDraft(t);
  if ((i.mode === 'acceptEdits' || i.mode === 'ask') && d.big) {
    return d.vague ? { kind: 'grill', key: 'mode:grill' } : { kind: 'plan', key: 'mode:plan' };
  }
  if (i.mode === 'plan' && d.big && d.vague && d.open >= 3)
    return { kind: 'grill', key: 'mode:grill' };
  if (i.mode === 'ask' && asksChange(t, d)) return { kind: 'allow', key: 'mode:allow' };
  // Only before the first message: later, a short reply in Plan is usually an answer to the plan.
  if (i.first && i.mode !== 'ask' && d.simple) return { kind: 'chat', key: 'mode:chat' };
  return null;
}

/** The suggestion from the agent's last reply, or null. */
function fromReply(r: NonNullable<SuggestInput['reply']>, mode: ComposerMode): Suggestion | null {
  const text = r.text.trim();
  const key = (k: string) => `reply:${r.turn}:${k}`;
  // The end of the reply is where an offer or the questions are.
  const tail = text.slice(-600);
  if (mode === 'ask' && OFFER.test(tail)) return { kind: 'offer', key: key('offer') };
  if (mode !== 'acceptEdits') return null;
  if (count(tail, /\?(?:\s|$)/g) >= 2) return { kind: 'grill', key: key('grill') };
  const steps = text.split('\n').filter((l) => /^\s*(?:[-*•]|\d+[.)])\s+/.test(l)).length;
  if (!r.toolsRan && steps >= 5 && PROPOSAL.test(text)) return { kind: 'plan', key: key('plan') };
  return null;
}

/** The AI check's pick as a suggestion: the same chips the rules show. */
function fromAi(a: NonNullable<SuggestInput['ai']>, mode: ComposerMode): Suggestion | null {
  if (a.mode === mode) return null;
  const key = `ai:${a.key}`;
  const by = a.by ? { by: a.by } : {};
  switch (a.mode) {
    case 'ask':
      return { kind: 'chat', key, ...by };
    case 'acceptEdits':
      return { kind: a.source === 'reply' ? 'offer' : 'allow', key, ...by };
    case 'plan':
      return { kind: 'plan', key, ...by };
    case 'grill':
      return { kind: 'grill', key, ...by };
  }
}

/** The one suggestion for this composer, or null. Pure; exported for tests. */
export function suggest(i: SuggestInput): Suggestion | null {
  const t = i.text.trim();
  if (i.pastedLines >= ATTACH_MIN_LINES) return { kind: 'attach', key: `attach:${i.pastedLines}` };
  if (i.refused && i.mode === 'ask')
    return { kind: 'refused', key: `refused:${i.refused.summary}` };
  const mr = MR_URL.exec(t)?.[0];
  if (mr) return { kind: 'mrThreads', url: mr, key: `mr:${mr}` };
  if (i.canContinueFresh && i.contextPct !== null && i.contextPct >= FRESH_MIN_PCT) {
    return { kind: 'fresh', key: 'fresh' };
  }
  // Typing: the draft speaks. An empty box: the agent's last reply does.
  const own = t ? fromDraft(t, i) : i.reply ? fromReply(i.reply, i.mode) : null;
  if (own) return own;
  return i.ai && (i.ai.source === 'draft') === !!t ? fromAi(i.ai, i.mode) : null;
}

/** Words a draft needs before the AI check may look at it. */
export const AI_DRAFT_MIN_WORDS = 25;
/** Characters a reply needs before the AI check may look at it. */
export const AI_REPLY_MIN_CHARS = 300;

/** The rules found nothing, but the draft is long enough to say something: the AI check may look. */
export function draftUnsure(i: SuggestInput): boolean {
  const t = i.text.trim();
  if (!t || FIGMA_URL.test(t) || MR_URL.test(t)) return false;
  return words(t) >= AI_DRAFT_MIN_WORDS && fromDraft(t, i) === null;
}

/** The rules found nothing in a long reply (Chat or Allow everything): the AI check may look. */
export function replyUnsure(i: SuggestInput): boolean {
  if (i.text.trim() || !i.reply || (i.mode !== 'ask' && i.mode !== 'acceptEdits')) return false;
  return i.reply.text.trim().length >= AI_REPLY_MIN_CHARS && fromReply(i.reply, i.mode) === null;
}
