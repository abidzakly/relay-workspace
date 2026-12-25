import { useEffect, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { INVITE_MAX } from '@relay/shared';
import { Combobox } from '@/components/Combobox';
import { usePeople, usePeopleStatus } from '@/lib/calendarApi';
import { PeopleProblem } from './PeopleProblem';
import { useConnect } from '@/lib/oauthApi';
import { cn } from '@/lib/utils';
import { EMAIL_RE, emailsIn } from './invite';

/**
 * Guests as chips, the way a calendar's invite field works: type a name or an address (`@budi` works too) and pick a
 * suggestion, or type a whole address and press Enter, Tab or a comma. A pasted list (`a@x.com, Budi <b@y.com>; …`,
 * a spreadsheet column) becomes one chip per address. Backspace in the empty field takes the last chip back.
 * Suggestions are guests of the meetings Relay reads and people invited before: nothing new is asked of Google.
 */
export function GuestsField({
  id,
  value,
  onChange,
  own,
  disabled,
}: {
  id: string;
  value: string[];
  onChange: (guests: string[]) => void;
  /** Your own addresses: never added (the calendar invites you as the organizer anyway). */
  own: string[];
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [query, setQuery] = useState('');
  // A short pause before asking the server, so each keystroke does not.
  useEffect(() => {
    const h = setTimeout(() => setQuery(text), 150);
    return () => clearTimeout(h);
  }, [text]);
  const found = usePeople(query, !disabled).data;
  const status = usePeopleStatus(!disabled);
  const people = found?.people ?? [];
  const contacts = useConnect('google', (st) => st.google.features.includes('contacts'));
  const ownSet = new Set(own.map((e) => e.toLowerCase()));

  /** Adds addresses; says why one was left out. */
  const add = (emails: string[]) => {
    const next = [...value];
    let msg: { text: string; bad: boolean } | null = null;
    for (const e of emails) {
      const email = e.trim().toLowerCase();
      if (!email || next.includes(email)) continue;
      if (ownSet.has(email)) {
        msg = { text: t('meetings.add.guestOwn'), bad: false };
        continue;
      }
      if (next.length >= INVITE_MAX) {
        msg = { text: t('meetings.add.guestsMax', { count: INVITE_MAX }), bad: true };
        break;
      }
      next.push(email);
    }
    if (next.length !== value.length) onChange(next);
    setNote(msg);
  };

  /**
   * Enter, Tab, a comma, leaving the field, or a pick: every address in the text becomes a chip ("Budi <b@y.com>"
   * works); a half-typed one stays to fix.
   */
  const commit = (raw: string) => {
    const typed = raw.trim().replace(/^@/, '');
    if (!typed) return;
    const found = EMAIL_RE.test(typed) ? [typed] : emailsIn(typed);
    if (found.length > 0) {
      add(found);
      setText('');
    } else if (typed.includes('@')) {
      setNote({ text: t('meetings.add.guestBad', { text: typed }), bad: true });
    }
  };

  const onType = (raw: string) => {
    // A paste (several characters at once), or a space typed right after a whole address.
    const pasted = raw.length - text.length > 1;
    const ended = /\s$/.test(raw) && EMAIL_RE.test(raw.trim().split(/\s+/).pop() ?? '');
    if (raw.includes('@') && (pasted || ended) && emailsIn(raw).length > 0) {
      commit(raw);
      return;
    }
    setNote(null);
    setText(raw.replace(/^@/, ''));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Backspace' && text === '' && value.length > 0) {
      e.preventDefault();
      onChange(value.slice(0, -1));
    } else if (e.key === ',' || e.key === ';') {
      e.preventDefault();
      commit(text);
    }
  };

  const options = people
    .filter((p) => !value.includes(p.email))
    .map((p) => ({
      value: p.email,
      label: p.name ? `${p.name} · ${p.email}` : p.email,
      hint:
        p.source === 'met'
          ? t('meetings.add.guestMet', { count: p.count })
          : p.source === 'invited'
            ? t('meetings.add.guestInvited')
            : p.source === 'directory'
              ? t('meetings.add.guestDirectory')
              : t('meetings.add.guestContact'),
    }));

  return (
    <div className="grid gap-2" onKeyDown={onKeyDown}>
      {value.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label={t('meetings.add.guests')}>
          {value.map((email) => (
            <li
              key={email}
              className="flex max-w-full items-center gap-1.5 rounded-full border border-hairline bg-card/60 py-0.5 pr-1 pl-1"
            >
              <span
                aria-hidden
                className="flex size-5 shrink-0 items-center justify-center rounded-full bg-foreground/10 text-[10px] font-medium uppercase"
              >
                {email[0]}
              </span>
              <span className="truncate text-xs">{email}</span>
              <button
                type="button"
                disabled={disabled}
                aria-label={t('meetings.add.guestRemove', { email })}
                title={t('meetings.add.guestRemove', { email })}
                onClick={() => onChange(value.filter((g) => g !== email))}
                className="rounded-full p-0.5 text-muted-foreground tactile hover:text-foreground"
              >
                <X className="size-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div id={id}>
        <Combobox
          value={text}
          onChange={onType}
          onCommit={commit}
          options={options}
          label={t('meetings.add.guestsLabel')}
          placeholder={t('meetings.add.guestsPlaceholder')}
          disabled={disabled}
          hideEmpty
          autoComplete="off"
          search
        />
      </div>
      <PeopleProblem
        problem={found?.problem ?? status.data?.problem ?? null}
        fixUrl={found?.fixUrl ?? status.data?.fixUrl}
      />
      {found?.contacts === 'allow' && text.trim().length > 1 ? (
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          {t('meetings.add.contactsAllow')}
          <button
            type="button"
            className="underline underline-offset-2 hover:text-foreground"
            disabled={contacts.start.isPending || contacts.waiting}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => contacts.start.mutate('contacts')}
          >
            {contacts.waiting ? t('meetings.add.inviteWaiting') : t('meetings.people.allow')}
          </button>
        </p>
      ) : null}
      {note ? (
        <p
          role={note.bad ? 'alert' : undefined}
          className={cn('text-xs', note.bad ? 'text-destructive' : 'text-muted-foreground')}
        >
          {note.text}
        </p>
      ) : null}
    </div>
  );
}
