import type { PersonHit } from '@relay/shared';
import type { Logger } from '../../util/logger';
import type { HttpClient } from '../httpClient';

const PEOPLE = 'https://people.googleapis.com/v1';
const MASK = 'names,emailAddresses';
/** Answers kept per query, so typing back and forth does not ask Google again. */
const CACHE_MS = 60_000;
/** A source that refused (no Workspace directory, a scope not granted) is left alone this long. */
const OFF_MS = 10 * 60_000;
/** Google keeps a lazy index: an empty search refreshes it, at most this often. */
const WARM_MS = 30 * 60_000;
/** People API off: asked again soon, so turning it on shows within seconds of Google letting it through. */
const API_OFF_MS = 20_000;

type Source = 'contacts' | 'other' | 'directory';

const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** People API persons -> hits (the first address of each). Pure. */
export function personHits(list: unknown, source: PersonHit['source']): PersonHit[] {
  const out: PersonHit[] = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const p = rec(rec(raw).person ?? raw);
    const emails = Array.isArray(p.emailAddresses) ? p.emailAddresses.map(rec) : [];
    const email = emails.find((e) => typeof e.value === 'string')?.value;
    if (typeof email !== 'string' || !email.includes('@')) continue;
    const names = Array.isArray(p.names) ? p.names.map(rec) : [];
    const name = names.find((n) => typeof n.displayName === 'string')?.displayName;
    out.push({
      email: email.toLowerCase().slice(0, 254),
      name: typeof name === 'string' ? name.slice(0, 200) : null,
      count: 0,
      source,
    });
  }
  return out;
}

/**
 * Searches the main Google account's people: saved contacts, "Other contacts" (people you e-mailed) and the
 * company directory (Workspace only). Read-only, each source on its own: one that refuses is skipped a while, so a
 * personal account (no directory) or a declined checkbox never breaks the others.
 */
export class PeopleDirectory {
  private readonly cache = new Map<string, { at: number; hits: PersonHit[] }>();
  private readonly off = new Map<Source, number>();
  private warmedAt = 0;
  /** Why Google's people could not be searched last time, for the Guests field and Settings. */
  problem: 'api_off' | 'scope' | null = null;
  /** The Cloud project Google named in its refusal, for a link straight to the right switch. */
  project: string | null = null;

  constructor(
    private readonly d: {
      http: HttpClient;
      log: Logger;
      token: () => Promise<string>;
      now: () => number;
    },
  ) {}

  async search(q: string, limit: number): Promise<PersonHit[]> {
    const query = q.trim().replace(/^@/, '').toLowerCase();
    if (query.length < 2) return [];
    const t = this.d.now();
    const hit = this.cache.get(query);
    if (hit && t - hit.at < CACHE_MS) return hit.hits.slice(0, limit);
    let token: string;
    try {
      token = await this.d.token();
    } catch {
      return [];
    }
    if (t - this.warmedAt > WARM_MS) {
      this.warmedAt = t;
      void this.warm(token);
    }
    const enc = encodeURIComponent(query);
    const [dir, contacts, other] = await Promise.all([
      this.ask(
        'directory',
        token,
        `${PEOPLE}/people:searchDirectoryPeople?query=${enc}&readMask=${MASK}&sources=DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE&pageSize=10`,
        'people',
        'directory',
      ),
      this.ask(
        'contacts',
        token,
        `${PEOPLE}/people:searchContacts?query=${enc}&readMask=${MASK}&pageSize=10`,
        'results',
        'contact',
      ),
      this.ask(
        'other',
        token,
        `${PEOPLE}/otherContacts:search?query=${enc}&readMask=${MASK}&pageSize=10`,
        'results',
        'contact',
      ),
    ]);
    const seen = new Set<string>();
    const hits = [...dir, ...contacts, ...other].filter((h) =>
      seen.has(h.email) ? false : (seen.add(h.email), true),
    );
    this.cache.set(query, { at: t, hits });
    if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value!);
    return hits.slice(0, limit);
  }

  /**
   * Whether searching works now, without a name to search: one cheap request (Google's own warm-up search), at most
   * every {@link API_OFF_MS} while it fails.
   */
  async check(): Promise<{ problem: PeopleDirectory['problem']; project: string | null }> {
    const t = this.d.now();
    if (
      t - this.checkedAt > API_OFF_MS ||
      (this.problem === null && t - this.checkedAt > WARM_MS)
    ) {
      this.checkedAt = t;
      this.off.delete('other');
      try {
        await this.ask(
          'other',
          await this.d.token(),
          `${PEOPLE}/otherContacts:search?query=&readMask=${MASK}`,
          'results',
          'contact',
        );
      } catch {
        // No token: nothing to say about the API.
      }
    }
    return { problem: this.problem, project: this.project };
  }

  private checkedAt = 0;

  /** Forgets answers and refusals (a new grant). */
  reset(): void {
    this.cache.clear();
    this.off.clear();
    this.warmedAt = 0;
  }

  private async ask(
    src: Source,
    token: string,
    url: string,
    key: string,
    as: PersonHit['source'],
  ): Promise<PersonHit[]> {
    if ((this.off.get(src) ?? 0) > this.d.now()) return [];
    if (src !== 'directory') this.problem = null;
    try {
      const res = await this.d.http.send({
        url,
        headers: { authorization: `Bearer ${token}` },
        timeoutMs: 4_000,
        maxRetries: 0,
      });
      if (res.status === 200) return personHits(rec(res.json)[key], as);
      // 403: not granted, People API off, or no directory (a personal account). 400: the same for the directory.
      if (res.status === 403 || res.status === 400 || res.status === 401) {
        const err = rec(rec(res.json).error);
        const text = `${String(err.status ?? '')} ${String(err.message ?? '')}`;
        // People API switched off in the Cloud project: every source fails the same way; say so, retry soon.
        const apiOff = /SERVICE_DISABLED|has not been used|is disabled/i.test(text);
        if (apiOff) {
          this.problem = 'api_off';
          this.project = /project (\d+)/.exec(text)?.[1] ?? this.project;
        } else if (src !== 'directory' && /insufficient|scope/i.test(text))
          this.problem ??= 'scope';
        this.off.set(src, this.d.now() + (apiOff ? API_OFF_MS : OFF_MS));
        this.d.log.info(
          { src, status: res.status, reason: String(err.message ?? '').slice(0, 300) },
          'people source unavailable',
        );
      }
    } catch {
      // Slow or down: this search goes without it.
    }
    return [];
  }

  /** Google's recommended empty searches, so the next real one sees fresh contacts. */
  private async warm(token: string): Promise<void> {
    for (const url of [
      `${PEOPLE}/people:searchContacts?query=&readMask=${MASK}`,
      `${PEOPLE}/otherContacts:search?query=&readMask=${MASK}`,
    ]) {
      await this.d.http
        .send({
          url,
          headers: { authorization: `Bearer ${token}` },
          timeoutMs: 4_000,
          maxRetries: 0,
        })
        .catch(() => undefined);
    }
  }
}
