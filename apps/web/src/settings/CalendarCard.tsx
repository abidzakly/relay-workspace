import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarIdSchema, type CalendarStatus, type GlobalConfigPublic } from '@relay/shared';
import { Field } from '@/components/Field';
import { TimeAgo } from '@/components/TimeAgo';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  useCalendarStatus,
  useConnectCalendar,
  useDisconnectCalendar,
  useRefreshMeetings,
  useSaveCalendarConfig,
} from '@/lib/calendarApi';
import { useSaveGlobal } from '@/lib/settingsApi';
import { PriorityRulesEditor } from '@/meetings/PriorityRulesEditor';
import { OAuthConnect } from './OAuthConnect';
import { ErrorAlert } from './SectionCard';
import { CalendarChecklist, ClientJsonLoader } from './googleParts';
import { MeetLinksSetup } from './MeetLinksSetup';
import { PeopleSetup } from './PeopleSetup';
import { Advanced, CopyLine, ExtLink } from './SetupGuide';

const LEAD_CHOICES = [
  { value: 0, label: 'At the start' },
  { value: 60, label: '1 min before' },
  { value: 120, label: '2 min before' },
  { value: 300, label: '5 min before' },
];

const KEY_LEAD_CHOICES = [
  { value: 300, label: '5 min before' },
  { value: 600, label: '10 min before' },
  { value: 900, label: '15 min before' },
  { value: 1800, label: '30 min before' },
];

const RANGE_CHOICES = [
  { value: 1, label: '24 hours' },
  { value: 3, label: '3 days' },
  { value: 7, label: '1 week' },
  { value: 14, label: '2 weeks' },
  { value: 31, label: '1 month' },
];

function parseIds(raw: string): { ids: string[]; bad: string | null } {
  const ids = [...new Set(raw.split(/[\s,]+/).filter(Boolean))];
  const bad = ids.find((id) => !CalendarIdSchema.safeParse(id).success) ?? null;
  return { ids, bad };
}

/**
 * Google Calendar inside the Google card: the read-only sign-in (Connect mode) or your own OAuth client (Advanced
 * mode), and the meeting alert preferences.
 */
export function CalendarSection({
  settings,
  advanced,
}: {
  settings: GlobalConfigPublic;
  advanced: boolean;
}) {
  const status = useCalendarStatus();
  return (
    <div className="grid gap-4">
      {status.error ? <ErrorAlert error={status.error} /> : null}
      {status.data ? (
        <CalendarForm
          key={JSON.stringify([status.data.config, status.data.clientSecretSet])}
          status={status.data}
          settings={settings}
          advanced={advanced}
        />
      ) : null}
    </div>
  );
}

function CalendarForm({
  status,
  settings,
  advanced,
}: {
  status: CalendarStatus;
  settings: GlobalConfigPublic;
  advanced: boolean;
}) {
  const { t } = useTranslation();
  const save = useSaveCalendarConfig();
  const connect = useConnectCalendar();
  const disconnect = useDisconnectCalendar();
  const refresh = useRefreshMeetings();
  const saveGlobal = useSaveGlobal();

  const [clientId, setClientId] = useState(status.config.clientId);
  const [secret, setSecret] = useState('');
  const [idsRaw, setIdsRaw] = useState(status.config.calendarIds.join(', '));
  const [lead, setLead] = useState(status.config.leadSeconds);
  const [range, setRange] = useState(status.config.lookAheadDays);
  const [rules, setRules] = useState(status.config.priorityRules);
  const [keyLead, setKeyLead] = useState(status.config.keyLeadSeconds);
  const cleanRules = rules
    .map((r) => ({ ...r, match: r.match.trim() }))
    .filter((r) => r.match !== '');
  const { ids, bad } = parseIds(idsRaw);

  const dirty =
    clientId.trim() !== status.config.clientId ||
    secret.trim() !== '' ||
    ids.join(',') !== status.config.calendarIds.join(',') ||
    lead !== status.config.leadSeconds ||
    range !== status.config.lookAheadDays ||
    keyLead !== status.config.keyLeadSeconds ||
    JSON.stringify(cleanRules) !== JSON.stringify(status.config.priorityRules);
  const clientChanges = clientId.trim() !== status.config.clientId || secret.trim() !== '';
  const ready = status.config.clientId !== '' && status.clientSecretSet;
  const featureOn = settings.features.calendar;
  const pushOn = settings.notifications.events.includes('meetingStarted');
  const remindOn = settings.notifications.events.includes('meetingTomorrow');
  const dayOn = settings.notifications.events.includes('meetingDay');

  const onSave = () =>
    save.mutate({
      clientId: clientId.trim(),
      calendarIds: ids.length ? ids : ['primary'],
      leadSeconds: lead,
      lookAheadDays: range,
      priorityRules: cleanRules,
      keyLeadSeconds: keyLead,
      ...(secret.trim() ? { clientSecret: secret.trim() } : {}),
    });

  const setEvent = (event: 'meetingStarted' | 'meetingTomorrow' | 'meetingDay', on: boolean) =>
    saveGlobal.mutate({
      patch: (s) => ({
        ...s,
        notifications: {
          ...s.notifications,
          events: on
            ? [...new Set([...s.notifications.events, event])]
            : s.notifications.events.filter((e) => e !== event),
        },
      }),
    });

  return (
    <div className="grid gap-5">
      {!featureOn ? (
        <Alert>
          <AlertTitle>Meetings is switched off</AlertTitle>
          <AlertDescription>
            Turn on “Meetings” under Settings &gt; General &gt; Features to read your calendar and
            show the alert.
          </AlertDescription>
        </Alert>
      ) : null}

      {!advanced ? (
        <OAuthConnect
          provider="google"
          feature="calendar"
          what="Read-only: Relay reads your meetings and never changes your calendar."
          disconnectNote="Signs Google out of Calendar and Drive together."
        />
      ) : null}

      {!advanced && featureOn ? <MeetLinksSetup /> : null}
      {!advanced && featureOn ? <PeopleSetup /> : null}

      {advanced ? (
        <Advanced summary="Your own Google OAuth client" open={!status.connected}>
          <p className="text-muted-foreground">
            Advanced mode reads the calendar through an OAuth client you make yourself. The Google
            sign-in, if any, is kept but not used.
          </p>
          <ol className="grid list-decimal gap-1.5 pl-5 text-muted-foreground">
            <li>
              Open{' '}
              <ExtLink href="https://console.cloud.google.com/projectcreate">Google Cloud</ExtLink>,
              pick or create a project, and enable the{' '}
              <ExtLink href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com">
                Google Calendar API
              </ExtLink>
              .
            </li>
            <li>
              Under{' '}
              <ExtLink href="https://console.cloud.google.com/auth/overview">
                Google Auth Platform
              </ExtLink>
              , set up the consent screen (External or Internal) and add yourself as a test user.
            </li>
            <li>
              Under{' '}
              <ExtLink href="https://console.cloud.google.com/auth/clients/create">Clients</ExtLink>
              , create an OAuth client of type <span className="text-foreground">Desktop app</span>.
              Copy its client ID and secret here.
            </li>
            <li>Save, then press Connect and allow read-only access.</li>
          </ol>
          <div className="grid gap-1.5">
            <Label>Redirect URI Relay uses (desktop clients accept it as is)</Label>
            <CopyLine value={status.redirectUri} label="redirect URI" />
          </div>
          <div className="grid gap-4">
            <ClientJsonLoader
              onClient={(c) => {
                setClientId(c.clientId);
                setSecret(c.clientSecret);
              }}
            />
            <Field label="OAuth client ID" htmlFor="gc-client">
              <Input
                id="gc-client"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder="1234…apps.googleusercontent.com"
                autoComplete="off"
              />
            </Field>
            <Field
              label="OAuth client secret"
              htmlFor="gc-secret"
              hint={
                status.clientSecretSet
                  ? 'Saved (encrypted). Type a new one to replace it.'
                  : undefined
              }
            >
              <Input
                id="gc-secret"
                type="password"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                placeholder={status.clientSecretSet ? '•••••••• saved' : 'GOCSPX-…'}
                autoComplete="off"
              />
            </Field>
          </div>
        </Advanced>
      ) : null}

      {status.connected ? (
        <div className="grid gap-2">
          <Label>Calendars to read</Label>
          <CalendarChecklist
            enabled={status.connected}
            advanced={advanced}
            value={ids}
            onChange={(next) => setIdsRaw(next.join(', '))}
          />
        </div>
      ) : null}
      <Advanced summary="Calendar ids by hand" open={!status.connected || !!bad}>
        <Field
          label="Calendars"
          htmlFor="gc-ids"
          error={bad ? `“${bad}” is not a calendar id.` : undefined}
          hint="“primary” is your own calendar. Add others by their id (Calendar settings > Integrate calendar), separated by commas. Public holidays (shown above the meetings, never as one): en.indonesian#holiday@group.v.calendar.google.com."
        >
          <Input id="gc-ids" value={idsRaw} onChange={(e) => setIdsRaw(e.target.value)} />
        </Field>
      </Advanced>
      <div className="grid gap-2">
        <Label>Show the alert</Label>
        <div className="flex flex-wrap gap-2">
          {LEAD_CHOICES.map((c) => (
            <Button
              key={c.value}
              type="button"
              size="sm"
              variant={lead === c.value ? 'default' : 'outline'}
              aria-pressed={lead === c.value}
              onClick={() => setLead(c.value)}
            >
              {c.label}
            </Button>
          ))}
        </div>
      </div>

      <div className="grid gap-2">
        <Label>Meetings page shows the next</Label>
        <div className="flex flex-wrap gap-2">
          {RANGE_CHOICES.map((c) => (
            <Button
              key={c.value}
              type="button"
              size="sm"
              variant={range === c.value ? 'default' : 'outline'}
              aria-pressed={range === c.value}
              onClick={() => setRange(c.value)}
            >
              {c.label}
            </Button>
          ))}
        </div>
      </div>

      <div className="grid gap-3 rounded-control border border-hairline p-4">
        <div className="grid gap-1">
          <Label>Meeting priority</Label>
          <p className="text-xs text-muted-foreground">
            <span className="text-emphasis">◆ Key</span> meetings never fade on the Meetings page,
            alert earlier and can remind you the day before. Quiet ones are dimmed. A meeting marked
            by hand on the Meetings page ignores these rules.
          </p>
        </div>
        <PriorityRulesEditor value={rules} onChange={setRules} />
        <div className="grid gap-2 pt-1">
          <Label>Show the alert for Key meetings</Label>
          <div className="flex flex-wrap gap-2">
            {KEY_LEAD_CHOICES.map((c) => (
              <Button
                key={c.value}
                type="button"
                size="sm"
                variant={keyLead === c.value ? 'default' : 'outline'}
                aria-pressed={keyLead === c.value}
                onClick={() => setKeyLead(c.value)}
              >
                {c.label}
              </Button>
            ))}
          </div>
        </div>
      </div>

      <ErrorAlert error={save.error ?? connect.error ?? disconnect.error ?? null} />

      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={!dirty || !!bad || save.isPending} onClick={onSave}>
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
        {status.connected ? (
          <>
            <Button variant="outline" disabled={refresh.isPending} onClick={() => refresh.mutate()}>
              {refresh.isPending ? 'Reading…' : 'Read now'}
            </Button>
            {advanced && status.via === 'own' ? (
              <Button
                variant="ghost"
                disabled={disconnect.isPending}
                onClick={() => disconnect.mutate()}
              >
                Disconnect
              </Button>
            ) : null}
          </>
        ) : advanced && ready ? (
          <Button
            variant="outline"
            disabled={dirty || connect.isPending}
            onClick={() => connect.mutate()}
          >
            {connect.isPending ? 'Opening Google…' : 'Connect with my own client'}
          </Button>
        ) : null}
        {advanced && dirty && clientChanges && status.connected ? (
          <span className="text-sm text-muted-foreground">
            Saving a new client disconnects the current sign-in.
          </span>
        ) : null}
      </div>

      {status.connected ? (
        <p className="text-sm text-muted-foreground">
          Signed in{status.accountEmail ? ` as ${status.accountEmail}` : ''}. Last read{' '}
          <TimeAgo at={status.lastSyncAt} />.
        </p>
      ) : null}
      {status.lastError ? (
        <Alert variant="destructive">
          <AlertTitle>Could not read the calendar</AlertTitle>
          <AlertDescription>{status.lastError}</AlertDescription>
        </Alert>
      ) : null}

      <div className="flex items-center justify-between gap-4 border-t pt-4">
        <div className="grid gap-1">
          <Label htmlFor="gc-push">Push notification when a meeting starts</Label>
          <p className="text-xs text-muted-foreground">
            Uses the browser push set up under Notifications. The floating alert shows either way.
          </p>
        </div>
        <Switch
          id="gc-push"
          checked={pushOn}
          disabled={saveGlobal.isPending}
          onCheckedChange={(on) => setEvent('meetingStarted', on)}
        />
      </div>
      <div className="flex items-center justify-between gap-4">
        <div className="grid gap-1">
          <Label htmlFor="gc-remind">Day-before reminder for Key meetings</Label>
          <p className="text-xs text-muted-foreground">
            A push 24 hours before each Key meeting, e.g. “Tomorrow 14:00 · Sprint Review”.
          </p>
        </div>
        <Switch
          id="gc-remind"
          checked={remindOn}
          disabled={saveGlobal.isPending}
          onCheckedChange={(on) => setEvent('meetingTomorrow', on)}
        />
      </div>
      <div className="flex items-center justify-between gap-4">
        <div className="grid gap-1">
          <Label htmlFor="gc-day">{t('settings.calendarDay.label')}</Label>
          <p className="text-xs text-muted-foreground">{t('settings.calendarDay.hint')}</p>
        </div>
        <Switch
          id="gc-day"
          checked={dayOn}
          disabled={saveGlobal.isPending}
          onCheckedChange={(on) => setEvent('meetingDay', on)}
        />
      </div>
    </div>
  );
}
