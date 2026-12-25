import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Person } from '@/components/composer/Composer';
import { usePeople } from '@/lib/calendarApi';
import { useFeatures } from '@/lib/features';

/**
 * People for `@` in an agent chat: who the user can invite (meetings, past invitations, Google contacts, company
 * directory), searched as they type. A pick inserts `@<e-mail>`, so the agent gets an exact address for its meetings
 * tools. Off with Meetings; only what the connected accounts can see.
 */
export function usePeopleMention(): {
  people: Person[];
  onQuery: (q: string | null) => void;
} {
  const on = useFeatures().calendar;
  const [typed, setTyped] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const h = setTimeout(() => setQuery(typed), 150);
    return () => clearTimeout(h);
  }, [typed]);
  const found = usePeople(query, on && query.trim().length >= 2).data;
  const people = useMemo(
    () =>
      (query.trim().length >= 2 ? (found?.people ?? []) : []).map((p): Person => ({
        username: p.email,
        name: p.name ?? null,
        avatar: null,
      })),
    [found, query],
  );
  const onQuery = useCallback((q: string | null) => setTyped(q ?? ''), []);
  return { people, onQuery };
}
