import type { MeetingTranscript } from '@relay/shared';
import type { HttpClient } from '../httpClient';

const MEET = 'https://meet.googleapis.com/v2';
/** What a follow-up takes (its notes field). */
export const TRANSCRIPT_MAX = 20_000;
/** Pages of 100 entries read at most: a long call is cut at {@link TRANSCRIPT_MAX} anyway. */
const ENTRY_PAGES = 20;
const PARTICIPANT_PAGES = 3;
/** A conference counts as this meeting when it started this close to the meeting's time. */
const SLACK = 2 * 3_600_000;

const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(rec) : []);

/** The Meet code of a join link (`abc-defg-hij`), or null when it is not a Google Meet link. Pure. */
export function meetCodeOf(joinUrl: string | null): string | null {
  if (!joinUrl) return null;
  const m = /^https:\/\/meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3})(?:[/?#]|$)/i.exec(
    joinUrl.trim(),
  );
  return m ? m[1]!.toLowerCase() : null;
}

export interface Spoken {
  participant: string;
  text: string;
}

/**
 * Entries -> one line per turn (`Name: what they said`), turns of the same speaker joined, cut at `max` characters on
 * a line boundary. Pure.
 */
export function transcriptText(
  entries: Spoken[],
  names: Map<string, string>,
  max = TRANSCRIPT_MAX,
): { text: string; cut: boolean; speakers: number } {
  const turns: { who: string; text: string }[] = [];
  for (const e of entries) {
    const text = e.text.trim();
    if (!text) continue;
    const who = names.get(e.participant) ?? 'Someone';
    const last = turns.at(-1);
    if (last && last.who === who) last.text += ` ${text}`;
    else turns.push({ who, text });
  }
  let out = '';
  let cut = false;
  for (const t of turns) {
    const line = `${t.who}: ${t.text}\n`;
    if (out.length + line.length > max) {
      cut = true;
      break;
    }
    out += line;
  }
  return { text: out.trimEnd(), cut, speakers: new Set(turns.map((t) => t.who)).size };
}

class MeetRefused extends Error {
  constructor(readonly state: 'allow' | 'unavailable') {
    super(state);
  }
}

async function getJson(
  http: HttpClient,
  token: string,
  url: string,
): Promise<Record<string, unknown>> {
  const res = await http.send({ url, headers: { authorization: `Bearer ${token}` } });
  if (res.status === 200) return rec(res.json);
  if (res.status === 404) return {};
  if (res.status === 401 || res.status === 403) {
    const err = rec(rec(res.json).error);
    const reason = JSON.stringify(err.details ?? '') + String(err.message ?? '');
    // A missing scope says so; anything else (API switched off, admin policy) cannot be fixed with Allow.
    throw new MeetRefused(/scope|insufficient/i.test(reason) ? 'allow' : 'unavailable');
  }
  throw new Error(`Google Meet answered HTTP ${res.status}`);
}

async function pages(
  http: HttpClient,
  token: string,
  base: string,
  key: string,
  max: number,
): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  let next: string | null = null;
  for (let i = 0; i < max; i += 1) {
    const sep = base.includes('?') ? '&' : '?';
    const j = await getJson(
      http,
      token,
      `${base}${sep}pageSize=100${next ? `&pageToken=${encodeURIComponent(next)}` : ''}`,
    );
    out.push(...list(j[key]));
    next = str(j.nextPageToken);
    if (!next) break;
  }
  return out;
}

/**
 * Reads the transcript of the call held in this Meet room around the meeting's time: the latest conference that
 * started within two hours of it, its finished transcripts, and who spoke. Read-only.
 */
export async function readTranscript(
  http: HttpClient,
  token: string,
  m: { code: string; start: number; end: number },
): Promise<MeetingTranscript> {
  const empty = { text: '', cut: false, speakers: 0 };
  try {
    const iso = (ms: number) => new Date(ms).toISOString();
    const filter = `space.meeting_code = "${m.code}" AND start_time>="${iso(m.start - SLACK)}" AND start_time<="${iso(m.end + SLACK)}"`;
    const recs = list(
      (await getJson(http, token, `${MEET}/conferenceRecords?filter=${encodeURIComponent(filter)}`))
        .conferenceRecords,
    );
    const record = recs[0];
    const name = str(record?.name);
    if (!record || !name) return { state: 'none', ...empty };
    if (!str(record.endTime)) return { state: 'live', ...empty };

    const transcripts = list(
      (await getJson(http, token, `${MEET}/${name}/transcripts`)).transcripts,
    );
    if (transcripts.length === 0) return { state: 'none', ...empty };
    const done = transcripts.filter((t) => str(t.state) !== 'STARTED');
    if (done.length === 0) return { state: 'pending', ...empty };

    const names = new Map<string, string>();
    for (const p of await pages(
      http,
      token,
      `${MEET}/${name}/participants`,
      'participants',
      PARTICIPANT_PAGES,
    )) {
      const who =
        str(rec(p.signedinUser).displayName) ??
        str(rec(p.anonymousUser).displayName) ??
        str(rec(p.phoneUser).displayName);
      const id = str(p.name);
      if (id && who) names.set(id, who);
    }
    const entries: Spoken[] = [];
    for (const t of done) {
      const tn = str(t.name);
      if (!tn) continue;
      for (const e of await pages(
        http,
        token,
        `${MEET}/${tn}/entries`,
        'transcriptEntries',
        ENTRY_PAGES,
      )) {
        entries.push({ participant: str(e.participant) ?? '', text: str(e.text) ?? '' });
      }
    }
    const out = transcriptText(entries, names);
    return { state: out.text ? 'ready' : 'none', ...out };
  } catch (e) {
    if (e instanceof MeetRefused) return { state: e.state, ...empty };
    throw e;
  }
}
