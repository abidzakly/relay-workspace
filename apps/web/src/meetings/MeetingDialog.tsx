import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { CalendarClock, Check, Copy, Download, ExternalLink, X } from 'lucide-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import {
  LOCAL_SOURCE_ID,
  safeExternalUrl,
  type AiGeneratedBy,
  type CalendarSource,
  type LocalMeeting,
  type LocalMeetingInput,
  type Meeting,
  type MeetingCreated,
} from '@relay/shared';
import { AiInfo } from '@/components/AiInfo';
import { Field } from '@/components/Field';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { DatePicker } from '@/components/ui/date-picker';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { describeError } from '@/lib/api';
import { useConnect } from '@/lib/oauthApi';
import {
  useCancelAccountMeeting,
  useCreateMeeting,
  useEditAccountMeeting,
  useDeleteMeeting,
  useMeetLinks,
  useMeetings,
  useUpdateMeeting,
  useMeetingAgenda,
} from '@/lib/calendarApi';
import { cn } from '@/lib/utils';
import { Link2, Sparkles, Video } from 'lucide-react';
import { useAiStatus } from '@/lib/cockpitApi';
import { Dropdown } from '@/components/Dropdown';
import { Spinner } from '@/components/loading';
import { FindTime } from './FindTime';
import { FreeBusyAllow } from './FreeBusyAllow';
import { GuestsField } from './GuestsField';
import { downloadIcs, icsText, inviteText, whenText } from './invite';
import { copyText, useMeetStore, type SchedulePrefill } from './meetStore';
import { GeneratedBy } from '@/components/GeneratedBy';

/** The account last saved to, picked again when guests are added. */
const TARGET_KEY = 'relay.meetings.saveTo';
const lastTarget = () => {
  try {
    return localStorage.getItem(TARGET_KEY);
  } catch {
    return null;
  }
};
const rememberTarget = (id: string) => {
  try {
    localStorage.setItem(TARGET_KEY, id);
  } catch {
    // Private mode: nothing to remember.
  }
};

/** Lengths offered (minutes): a lecture is often 100 or 150. */
const LENGTHS = [30, 45, 60, 90, 100, 120, 150, 180, 240];
const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');

/** Epoch -> the DatePicker's `YYYY-MM-DDTHH:mm` (local time). */
const toLocalInput = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const toDateInput = (at: number) => toLocalInput(at).slice(0, 10);
/** The next round half hour from now. */
const nextSlot = () => Math.ceil(Date.now() / 1_800_000) * 1_800_000;

export interface MeetingDialogEdit {
  meeting: LocalMeeting;
  /** The occurrence it was opened from (a repeating meeting can drop just this one). */
  occurrence?: number;
}

/** How a target is named: Relay itself, or `<account> · <provider>`. Never one service's name hard-coded. */
export function targetLabel(t: TFunction, s: CalendarSource) {
  if (s.kind === 'local') return t('meetings.add.targetLocal');
  return t('meetings.add.targetAccount', {
    account: s.account ?? s.label ?? '',
    provider: t(`meetings.provider.${s.kind}`),
  });
}

/** Add a meeting, or edit / delete one added in Relay. */
export function MeetingDialog({
  open,
  onOpenChange,
  targets,
  edit,
  prefill,
  account,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targets: CalendarSource[];
  edit?: MeetingDialogEdit | null;
  /** A new meeting, filled in (a link made for later). */
  prefill?: SchedulePrefill | null;
  /** A meeting you organise on a Google or Microsoft account, to change or cancel. */
  account?: Meeting | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        {open ? (
          <MeetingForm
            key={edit?.meeting.id ?? account?.id ?? 'new'}
            targets={targets}
            edit={edit ?? null}
            account={edit ? null : (account ?? null)}
            prefill={edit || account ? null : (prefill ?? null)}
            onDone={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function MeetingForm({
  targets,
  edit,
  account: acct,
  prefill,
  onDone,
}: {
  targets: CalendarSource[];
  edit: MeetingDialogEdit | null;
  account: Meeting | null;
  prefill: SchedulePrefill | null;
  onDone: () => void;
}) {
  const { t, i18n } = useTranslation();
  const create = useCreateMeeting();
  const update = useUpdateMeeting();
  const remove = useDeleteMeeting();
  const { confirm, confirmDialog } = useConfirm();
  const m = edit?.meeting;
  const editAcct = useEditAccountMeeting();
  const cancelAcct = useCancelAccountMeeting();
  // What the form starts from: a meeting in Relay, one on an account, or nothing yet.
  const was = m ?? acct;

  const startAt = was?.start ?? prefill?.start ?? nextSlot();
  const [title, setTitle] = useState(was?.title ?? prefill?.title ?? '');
  const [start, setStart] = useState(toLocalInput(startAt));
  const [length, setLength] = useState(
    was ? Math.round((was.end - was.start) / 60_000) : (prefill?.minutes ?? 60),
  );
  const [repeat, setRepeat] = useState(!!(m?.repeat ?? prefill?.repeat));
  const [weekdays, setWeekdays] = useState<number[]>(
    m?.repeat?.weekdays ?? prefill?.repeat?.weekdays ?? [new Date(startAt).getDay()],
  );
  const [until, setUntil] = useState(
    m?.repeat?.until ?? prefill?.repeat?.until ?? toDateInput(startAt + 16 * 7 * DAY_MS),
  );
  const startLink = useMeetStore((s) => s.start);
  const savedLinks = useMeetLinks().data?.links ?? [];
  const filling = useMeetStore((s) => s.filling);
  const [joinUrl, setJoinUrl] = useState(was?.joinUrl ?? prefill?.joinUrl ?? '');
  const [place, setPlace] = useState(was?.place ?? prefill?.place ?? '');
  const [notes, setNotes] = useState(m?.notes ?? prefill?.notes ?? '');
  // Who wrote the agenda in the notes; cleared once the notes are edited by hand.
  const [agendaBy, setAgendaBy] = useState<AiGeneratedBy | null>(null);
  const [unsure, setUnsure] = useState(prefill?.unsure ?? []);
  const aiOn = (useAiStatus().data?.engine ?? 'none') !== 'none';
  const agenda = useMeetingAgenda();
  const [target, setTarget] = useState(LOCAL_SOURCE_ID);
  // Picked by hand: guests no longer move it to an account.
  const pickedTarget = useRef(false);
  const [guests, setGuests] = useState<string[]>(
    m?.guests ?? acct?.guests.map((g) => g.email) ?? prefill?.guests ?? [],
  );
  const [conference, setConference] = useState<LocalMeetingInput['conference']>(
    prefill?.conference ?? 'none',
  );
  const [saved, setSaved] = useState<{
    created: MeetingCreated;
    meeting: LocalMeetingInput;
    updated?: boolean;
  } | null>(null);
  const targetSrc = targets.find((s) => s.id === target);
  // The call link a calendar can make with the event itself: Meet on Google, Teams on Microsoft.
  const linkKind = acct
    ? acct.sourceKind === 'google' && acct.provider !== 'meet'
      ? ('meet' as const)
      : acct.sourceKind === 'microsoft' && acct.provider !== 'teams'
        ? ('teams' as const)
        : null
    : !m
      ? targetSrc?.kind === 'google'
        ? ('meet' as const)
        : targetSrc?.kind === 'microsoft'
          ? ('teams' as const)
          : null
      : null;
  const own = targets.map((s) => s.account).filter((a): a is string => !!a);
  const list = useMeetings().data;
  const meetings = list?.meetings;
  const inviteSetup = list?.inviteSetup ?? 'ready';
  const allow = useConnect('google', (st) => st.google.features.includes('calendarWrite'));

  // Guests are meant to be invited: save to an account that sends the invitations, unless you chose otherwise.
  useEffect(() => {
    if (m || pickedTarget.current || guests.length === 0 || target !== LOCAL_SOURCE_ID) return;
    const accounts = targets.filter((x) => x.kind !== 'local');
    const next = accounts.find((x) => x.id === lastTarget()) ?? accounts[0];
    if (next) setTarget(next.id);
  }, [guests.length, targets, target, m]);

  const lengths = useMemo(() => [...new Set([...LENGTHS, length])].sort((a, b) => a - b), [length]);
  const dayNames = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(i18n.language, { weekday: 'short' });
    // 4 Jan 1970 was a Sunday.
    return [0, 1, 2, 3, 4, 5, 6].map((d) => fmt.format(new Date(Date.UTC(1970, 0, 4 + d, 12))));
  }, [i18n.language]);

  const startMs = new Date(start).getTime();
  const endMs = startMs + length * 60_000;
  // Meetings Relay already shows in the same slot (this one left out when editing).
  const clashes = Number.isFinite(startMs)
    ? (meetings ?? []).filter(
        (x) =>
          x.start < endMs &&
          x.end > startMs &&
          !x.dismissed &&
          x.id !== acct?.id &&
          !(m && x.sourceKind === 'local' && x.id.startsWith(`${LOCAL_SOURCE_ID}|${m.id}|`)),
      )
    : [];
  const linkBad = joinUrl.trim() !== '' && safeExternalUrl(joinUrl.trim()) === null;
  const ready =
    title.trim() !== '' &&
    Number.isFinite(startMs) &&
    !linkBad &&
    (!repeat || (weekdays.length > 0 && until >= start.slice(0, 10)));
  const busy =
    create.isPending ||
    update.isPending ||
    remove.isPending ||
    editAcct.isPending ||
    cancelAcct.isPending;
  const error = create.error ?? update.error ?? remove.error ?? editAcct.error ?? cancelAcct.error;
  const acctName = acct
    ? (targets.find((x) => x.id === acct.sourceId)?.account ??
      t(`meetings.provider.${acct.sourceKind}`))
    : '';

  const input = (): LocalMeetingInput => ({
    title: title.trim(),
    start: startMs,
    end: startMs + length * 60_000,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    joinUrl: joinUrl.trim() || null,
    place: place.trim() || null,
    notes: notes.trim() || null,
    repeat: repeat ? { weekdays, until } : null,
    guests,
    conference: linkKind && conference === linkKind ? conference : 'none',
  });

  const onSave = () => {
    if (!ready) return;
    if (acct) {
      const meeting = input();
      editAcct.mutate(
        {
          id: acct.id,
          title: meeting.title,
          start: meeting.start,
          end: meeting.end,
          timeZone: meeting.timeZone,
          joinUrl: meeting.joinUrl,
          place: meeting.place,
          guests: meeting.guests,
          conference: meeting.conference,
        },
        {
          onSuccess: ({ created }) =>
            meeting.guests.length > 0 || acct.guests.length > 0 || meeting.conference !== 'none'
              ? setSaved({ created, meeting, updated: true })
              : onDone(),
        },
      );
      return;
    }
    if (m) update.mutate({ id: m.id, meeting: input() }, { onSuccess: onDone });
    else {
      const meeting = input();
      if (target !== LOCAL_SOURCE_ID) rememberTarget(target);
      create.mutate(
        { meeting, target },
        {
          // Something to hand on (a made link, invitations, an invite to send yourself): show it; else close.
          onSuccess: ({ created }) =>
            created.target !== LOCAL_SOURCE_ID || meeting.guests.length > 0
              ? setSaved({ created, meeting })
              : onDone(),
        },
      );
    }
  };

  const onCancelAcct = async () => {
    if (!acct) return;
    const n = acct.guests.length;
    const ok = await confirm({
      title: t('meetings.add.cancelEventTitle', { name: acct.title }),
      description: [
        n > 0
          ? t('meetings.add.cancelEventGuests', { count: n })
          : t('meetings.add.cancelEventNoGuests', { account: acctName }),
        acct.seriesId ? t('meetings.add.cancelEventOne') : null,
        t('meetings.add.cancelEventFinal'),
      ]
        .filter(Boolean)
        .join(' '),
      confirmLabel: t('meetings.add.cancelEvent'),
      destructive: true,
    });
    if (ok) cancelAcct.mutate(acct.id, { onSuccess: onDone });
  };

  const onRemove = async (one: boolean) => {
    if (!m) return;
    const ok = await confirm({
      title: t(one ? 'meetings.add.removeOneTitle' : 'meetings.add.removeTitle', { name: m.title }),
      description: t(one ? 'meetings.add.removeOneBody' : 'meetings.add.removeBody'),
      confirmLabel: t('meetings.add.remove'),
      destructive: true,
    });
    if (!ok) return;
    remove.mutate(
      {
        id: m.id,
        ...(one && edit?.occurrence !== undefined ? { occurrence: edit.occurrence } : {}),
      },
      { onSuccess: onDone },
    );
  };

  const fmtLength = (min: number) => {
    if (min < 60) return t('meetings.add.minutes', { count: min });
    if (min % 60 === 0) return t('meetings.add.hoursOnly', { count: min / 60 });
    return t('meetings.add.hours', { h: Math.floor(min / 60), m: min % 60 });
  };

  if (saved) return <SavedView {...saved} onDone={onDone} />;
  const hide = acct !== null; // an account meeting: no repeat, notes or target here

  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {m || acct ? t('meetings.add.titleEdit') : t('meetings.add.titleNew')}
        </DialogTitle>
        <DialogDescription>
          {acct
            ? t(acct.seriesId ? 'meetings.add.ledeAccountOne' : 'meetings.add.ledeAccount', {
                account: acctName,
              })
            : t('meetings.add.lede')}
        </DialogDescription>
      </DialogHeader>
      {prefill?.note ? (
        <p role="status" className="-mt-2 text-sm text-muted-foreground">
          {t('meetings.quick.unclear', { note: prefill.note })}
        </p>
      ) : null}
      {prefill?.generatedBy ? (
        <GeneratedBy by={prefill.generatedBy} verb="filled" className="-mt-2" />
      ) : null}

      <Field label={t('meetings.add.name')} htmlFor="mt-title">
        <Input
          id="mt-title"
          value={title}
          maxLength={300}
          autoFocus
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t('meetings.add.namePlaceholder')}
          autoComplete="off"
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Field label={t('meetings.add.start')} htmlFor="mt-start">
          <DatePicker id="mt-start" kind="datetime" value={start} onChange={setStart} />
        </Field>
        <Field label={t('meetings.add.length')} htmlFor="mt-length">
          <Select
            id="mt-length"
            value={String(length)}
            onChange={(e) => setLength(Number(e.target.value))}
          >
            {lengths.map((l) => (
              <option key={l} value={String(l)}>
                {fmtLength(l)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {clashes.length > 0 ? (
        <p className="-mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
          <CalendarClock className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">
            {t('meetings.add.clash', {
              title: clashes[0]!.title,
              time: whenText(i18n.language, clashes[0]!.start, clashes[0]!.end),
            })}
            {clashes.length > 1
              ? ` ${t('meetings.add.clashMore', { count: clashes.length - 1 })}`
              : ''}
          </span>
        </p>
      ) : null}
      <FindTime
        length={length}
        guests={guests}
        {...(acct ? { ignore: acct.id } : {})}
        onPick={(ms) => setStart(toLocalInput(ms))}
      />

      {hide ? null : (
        <div className="grid gap-3 rounded-control border border-hairline p-4">
          <div className="flex items-center justify-between gap-4">
            <div className="grid gap-1">
              <Label htmlFor="mt-repeat">{t('meetings.add.repeat')}</Label>
              <p className="text-xs text-muted-foreground">{t('meetings.add.repeatHint')}</p>
            </div>
            <Switch id="mt-repeat" checked={repeat} onCheckedChange={setRepeat} />
          </div>
          {repeat ? (
            <div className="grid gap-4 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <div className="grid gap-1.5">
                <Label>{t('meetings.add.days')}</Label>
                <div className="flex flex-wrap gap-1.5">
                  {dayNames.map((name, d) => {
                    const on = weekdays.includes(d);
                    return (
                      <Button
                        key={d}
                        type="button"
                        size="sm"
                        variant={on ? 'default' : 'outline'}
                        aria-pressed={on}
                        className={cn('min-w-11 px-2')}
                        onClick={() =>
                          setWeekdays((w) => (on ? w.filter((x) => x !== d) : [...w, d].sort()))
                        }
                      >
                        {name}
                      </Button>
                    );
                  })}
                </div>
              </div>
              <Field label={t('meetings.add.until')} htmlFor="mt-until">
                <DatePicker
                  id="mt-until"
                  kind="date"
                  value={until}
                  min={start.slice(0, 10)}
                  onChange={setUntil}
                />
              </Field>
            </div>
          ) : null}
        </div>
      )}

      <Field label={t('meetings.add.guests')} htmlFor="mt-guests">
        <GuestsField id="mt-guests" value={guests} onChange={setGuests} own={own} />
        <FreeBusyAllow count={guests.length} />
        {unsure.map((u) => (
          <div key={u.name} className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-muted-foreground">
              {u.options.length > 0
                ? t('meetings.quick.who', { name: u.name })
                : t('meetings.quick.nobody', { name: u.name })}
            </span>
            {u.options.map((o) => (
              <button
                key={o.email}
                type="button"
                className="rounded-full border border-hairline px-2 py-0.5 hover:bg-accent"
                onClick={() => {
                  setGuests((g) => (g.includes(o.email) ? g : [...g, o.email]));
                  setUnsure((list) => list.filter((x) => x.name !== u.name));
                }}
              >
                {o.name ?? o.email}
                {o.name ? <span className="text-muted-foreground"> · {o.email}</span> : null}
              </button>
            ))}
            <button
              type="button"
              className="text-muted-foreground underline underline-offset-2 hover:text-foreground"
              onClick={() => setUnsure((list) => list.filter((x) => x.name !== u.name))}
            >
              {t('meetings.quick.skip')}
            </button>
          </div>
        ))}
        {acct && guests.length + acct.guests.length > 0 ? (
          <p className="text-xs text-muted-foreground">
            {t('meetings.add.guestsHintUpdate', { account: acctName })}
          </p>
        ) : guests.length > 0 && !m ? (
          target !== LOCAL_SOURCE_ID ? (
            <p className="text-xs text-muted-foreground">
              {t('meetings.add.guestsHintAccount', {
                account: targetSrc?.account ?? targetSrc?.label ?? '',
              })}
            </p>
          ) : inviteSetup === 'ready' ? (
            <p className="text-xs text-muted-foreground">{t('meetings.add.guestsHintLocal')}</p>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-emphasis/25 bg-emphasis/[0.05] px-3 py-2">
              <p className="min-w-0 flex-1 text-xs">
                {inviteSetup === 'allow'
                  ? t('meetings.add.inviteAllow', {
                      // The main sign-in is the source with the bare `google` id.
                      account: list?.sources.find((x) => x.id === 'google')?.account ?? 'Google',
                    })
                  : t('meetings.add.inviteConnect')}
              </p>
              {inviteSetup === 'allow' ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={allow.start.isPending || allow.waiting}
                  onClick={() => allow.start.mutate('calendarWrite')}
                >
                  {allow.waiting
                    ? t('meetings.add.inviteWaiting')
                    : t('meetings.add.inviteAllowButton')}
                </Button>
              ) : (
                <Button asChild size="sm" variant="outline">
                  <Link to="/settings#calendar-accounts" onClick={onDone}>
                    {t('meetings.add.inviteConnectButton')}
                  </Link>
                </Button>
              )}
            </div>
          )
        ) : null}
      </Field>

      {!m && !acct && targets.length > 1 ? (
        <Field label={t('meetings.add.saveTo')} htmlFor="mt-target">
          <Select
            id="mt-target"
            value={target}
            onChange={(e) => {
              pickedTarget.current = true;
              setTarget(e.target.value);
              setConference('none');
            }}
          >
            {targets.map((s) => (
              <option key={s.id} value={s.id}>
                {targetLabel(t, s)}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}

      <Field
        label={t('meetings.add.joinUrl')}
        htmlFor="mt-join"
        error={linkBad ? t('meetings.add.joinBad') : undefined}
      >
        {linkKind && conference === linkKind ? (
          <div className="flex h-9 items-center gap-2 rounded-control border border-hairline bg-card/60 pr-1 pl-3 text-sm">
            <Video className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1 truncate">
              {t(
                linkKind === 'meet'
                  ? 'meetings.add.conferenceMeet'
                  : 'meetings.add.conferenceTeams',
              )}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setConference('none')}
              title={t('meetings.add.conferenceRemove')}
            >
              <X className="size-3.5" aria-hidden />
              {t('meetings.add.conferenceRemove')}
            </Button>
          </div>
        ) : (
          <div className="flex gap-2">
            <Input
              id="mt-join"
              value={joinUrl}
              onChange={(e) => setJoinUrl(e.target.value)}
              placeholder={t('meetings.add.joinPlaceholder')}
              autoComplete="off"
              inputMode="url"
            />
            {savedLinks.length > 0 ? (
              <Dropdown
                searchable
                icon={Link2}
                label={t('meetings.add.fromLinks')}
                placeholder={t('meetings.add.fromLinks')}
                className="shrink-0"
                value={savedLinks.find((l) => l.uri === joinUrl.trim())?.id ?? null}
                options={savedLinks.map((l) => ({
                  value: l.id,
                  label: l.name ?? l.code ?? l.uri.replace(/^https:\/\//, ''),
                  hint: `${t(`meetings.make.provider.${l.provider}`)}${l.code && l.name ? ` · ${l.code}` : ''}`,
                }))}
                onChange={(id) => {
                  const l = savedLinks.find((x) => x.id === id);
                  if (!l) return;
                  setJoinUrl(l.uri);
                  if (!title.trim() && l.name) setTitle(l.name);
                }}
              />
            ) : null}
            <Button
              type="button"
              variant="outline"
              className="shrink-0"
              disabled={filling}
              title={t('meetings.add.generateHint')}
              onClick={() => {
                // Saved to an account, the calendar makes the link with the event (guests get it in the invite).
                if (linkKind) {
                  setConference(linkKind);
                  setJoinUrl('');
                } else startLink('later', { name: title.trim() || null, fill: setJoinUrl });
              }}
            >
              {filling ? <Spinner className="size-4" /> : <Video className="size-4" aria-hidden />}
              {filling ? t('meetings.add.generating') : t('meetings.add.generate')}
            </Button>
          </div>
        )}
      </Field>
      <Field label={t('meetings.add.place')} htmlFor="mt-place">
        <Input
          id="mt-place"
          value={place}
          maxLength={200}
          onChange={(e) => setPlace(e.target.value)}
          placeholder={t('meetings.add.placePlaceholder')}
          autoComplete="off"
        />
      </Field>
      {hide ? null : (
        <Field label={t('meetings.add.notes')} htmlFor="mt-notes">
          <Textarea
            id="mt-notes"
            rows={2}
            value={notes}
            maxLength={2000}
            onChange={(e) => {
              setNotes(e.target.value);
              setAgendaBy(null);
            }}
            placeholder={t('meetings.add.notesPlaceholder')}
          />
          {agendaBy ? <GeneratedBy by={agendaBy} /> : null}
          {aiOn ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={agenda.isPending || title.trim() === ''}
                title={title.trim() === '' ? t('meetings.quick.agendaNeedsTitle') : undefined}
                onClick={() =>
                  agenda.mutate(
                    { title: title.trim(), minutes: length, guests, notes },
                    {
                      onSuccess: (r) => {
                        setNotes(r.agenda);
                        setAgendaBy(r.generatedBy);
                      },
                    },
                  )
                }
              >
                {agenda.isPending ? (
                  <Spinner className="size-4" />
                ) : (
                  <Sparkles className="size-4" aria-hidden />
                )}
                {agenda.isPending ? t('meetings.quick.agendaWorking') : t('meetings.quick.agenda')}
              </Button>
              <AiInfo feature="meeting-agenda" />
              {agenda.error ? (
                <span className="text-xs text-destructive">{describeError(agenda.error)}</span>
              ) : null}
            </div>
          ) : null}
        </Field>
      )}

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {describeError(error)}
        </p>
      ) : null}

      <DialogFooter className="flex flex-wrap items-center gap-2 sm:justify-between">
        <div className="flex flex-wrap gap-2">
          {acct ? (
            <Button
              type="button"
              variant="ghost"
              className="text-destructive"
              disabled={busy}
              onClick={() => void onCancelAcct()}
            >
              {t('meetings.add.cancelEvent')}
            </Button>
          ) : m ? (
            m.repeat && edit?.occurrence !== undefined ? (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void onRemove(true)}
                >
                  {t('meetings.add.removeOne')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive"
                  disabled={busy}
                  onClick={() => void onRemove(false)}
                >
                  {t('meetings.add.removeAll')}
                </Button>
              </>
            ) : (
              <Button
                type="button"
                variant="ghost"
                className="text-destructive"
                disabled={busy}
                onClick={() => void onRemove(false)}
              >
                {t('meetings.add.remove')}
              </Button>
            )
          ) : null}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onDone}>
            {t('meetings.add.cancel')}
          </Button>
          <Button type="submit" disabled={!ready || busy}>
            {create.isPending || update.isPending || editAcct.isPending
              ? t('meetings.add.saving')
              : t('meetings.add.save')}
          </Button>
        </div>
      </DialogFooter>
      {confirmDialog}
    </form>
  );
}

/** After saving: the link the calendar made, who was invited, and the invite to send yourself from Relay. */
function SavedView({
  created,
  meeting,
  updated = false,
  onDone,
}: {
  created: MeetingCreated;
  meeting: LocalMeetingInput;
  /** A change to a meeting already on the calendar: guests got an update, not a first invitation. */
  updated?: boolean;
  onDone: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [copied, setCopied] = useState<'link' | 'invite' | null>(null);
  const joinUrl = created.joinUrl ?? meeting.joinUrl;
  const final = { ...meeting, joinUrl };
  const copy = (what: 'link' | 'invite', text: string) =>
    void copyText(text)
      .then(() => setCopied(what))
      .catch(() => undefined);
  const local = created.target === LOCAL_SOURCE_ID;

  return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle>{t('meetings.saved.title')}</DialogTitle>
        <DialogDescription>
          {meeting.title} · {whenText(i18n.language, meeting.start, meeting.end)}
        </DialogDescription>
      </DialogHeader>

      {joinUrl ? (
        <div className="flex items-center gap-2 rounded-control border border-hairline bg-card/60 py-1 pr-1 pl-3">
          <span className="min-w-0 flex-1 truncate font-mono text-xs">{joinUrl}</span>
          <Button type="button" variant="ghost" size="sm" onClick={() => copy('link', joinUrl)}>
            {copied === 'link' ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            {copied === 'link' ? t('meetings.saved.copied') : t('meetings.saved.copyLink')}
          </Button>
          <Button asChild variant="ghost" size="sm">
            <a href={joinUrl} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="size-3.5" aria-hidden />
              {t('meetings.saved.openLink')}
            </a>
          </Button>
        </div>
      ) : created.linkPending ? (
        <p className="text-sm text-muted-foreground">{t('meetings.saved.linkPending')}</p>
      ) : meeting.conference === 'teams' ? (
        <p className="text-sm text-muted-foreground">{t('meetings.saved.noTeams')}</p>
      ) : null}

      {created.invited > 0 ? (
        <p className="text-sm">
          {t(updated ? 'meetings.saved.updated' : 'meetings.saved.invited', {
            count: created.invited,
          })}
        </p>
      ) : null}

      {local && meeting.guests.length > 0 ? (
        <div className="grid gap-2">
          <p className="text-sm text-muted-foreground">{t('meetings.saved.localGuests')}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => copy('invite', inviteText(t, i18n.language, final))}
            >
              {copied === 'invite' ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              {copied === 'invite' ? t('meetings.saved.copied') : t('meetings.saved.copyInvite')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                downloadIcs(meeting.title, icsText(final, `${crypto.randomUUID()}@relay`))
              }
            >
              <Download className="size-3.5" aria-hidden />
              {t('meetings.saved.downloadIcs')}
            </Button>
          </div>
        </div>
      ) : null}

      <DialogFooter className="flex flex-wrap items-center gap-2 sm:justify-end">
        {created.htmlLink ? (
          <Button asChild variant="outline">
            <a href={created.htmlLink} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="size-4" aria-hidden />
              {t('meetings.saved.openCalendar')}
            </a>
          </Button>
        ) : null}
        <Button type="button" onClick={onDone} autoFocus>
          {t('meetings.saved.done')}
        </Button>
      </DialogFooter>
    </div>
  );
}
