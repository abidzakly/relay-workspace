import type { PersonHit } from '@relay/shared';
import type { RawMeeting } from './googleCalendar';

/** People you invited from Relay, newest first: `state.calendar.invited`. */
export const INVITED_KEY = 'calendar.invited';
/** How many invited addresses are remembered. */
export const INVITED_MAX = 300;

export interface InvitedEntry {
  email: string;
  at: number;
}

/** The newest `INVITED_MAX` addresses after inviting `emails` at `at`. Pure. */
export function rememberInvited(
  list: InvitedEntry[],
  emails: string[],
  at: number,
): InvitedEntry[] {
  const fresh = new Set(emails.map((e) => e.toLowerCase()));
  return [
    ...[...fresh].map((email) => ({ email, at })),
    ...list.filter((x) => !fresh.has(x.email)),
  ].slice(0, INVITED_MAX);
}

/**
 * People to suggest for `q` (part of a name or address; empty = the most frequent), from guests of the meetings Relay
 * reads and from past invitations. Your own addresses are left out. No new permission: nothing here asks a contacts
 * or directory API. Pure.
 */
export function searchPeople(o: {
  meetings: Pick<RawMeeting, 'guests'>[];
  invited: InvitedEntry[];
  own: string[];
  q: string;
  limit: number;
}): PersonHit[] {
  const own = new Set(o.own.map((e) => e.toLowerCase()));
  const byEmail = new Map<string, PersonHit>();
  for (const m of o.meetings) {
    for (const g of m.guests) {
      if (own.has(g.email)) continue;
      const hit = byEmail.get(g.email);
      if (hit) {
        hit.count += 1;
        hit.name ??= g.name;
      } else byEmail.set(g.email, { email: g.email, name: g.name, count: 1, source: 'met' });
    }
  }
  for (const x of o.invited) {
    if (own.has(x.email)) continue;
    const hit = byEmail.get(x.email);
    if (hit) hit.count += 1;
    else byEmail.set(x.email, { email: x.email, name: null, count: 1, source: 'invited' });
  }
  const q = o.q.trim().toLowerCase().replace(/^@/, '');
  const words = q.split(/\s+/).filter(Boolean);
  const matches = (p: PersonHit) => {
    const hay = `${p.email} ${p.name ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  };
  const starts = (p: PersonHit) =>
    q !== '' && (p.email.startsWith(q) || (p.name ?? '').toLowerCase().startsWith(q));
  return [...byEmail.values()]
    .filter(matches)
    .sort(
      (a, b) =>
        Number(starts(b)) - Number(starts(a)) ||
        b.count - a.count ||
        a.email.localeCompare(b.email),
    )
    .slice(0, o.limit);
}
