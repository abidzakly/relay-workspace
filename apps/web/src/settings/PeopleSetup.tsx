import { Check, KeyRound, Users } from 'lucide-react';
import { Trans, useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { usePeopleStatus } from '@/lib/calendarApi';
import { useConnect } from '@/lib/oauthApi';
import { inAccount } from './googleLink';
import { PeopleProblem } from '@/meetings/PeopleProblem';
import { useFreeBusy } from '@/meetings/FreeBusyAllow';
import { ErrorAlert } from './SectionCard';
import { Advanced, CopyLine, ExtLink, Steps } from './SetupGuide';

const SCOPES = [
  'https://www.googleapis.com/auth/contacts.other.readonly',
  'https://www.googleapis.com/auth/contacts.readonly',
  'https://www.googleapis.com/auth/directory.readonly',
  // Guests' busy times, for "Find a time" (asked from there).
  'https://www.googleapis.com/auth/calendar.freebusy',
];

/**
 * People to invite: whether the Guests field also searches the main Google account's contacts and company
 * directory, a one-click Allow, and the setup for whoever runs Relay, every step linked to its console page.
 */
export function PeopleSetup() {
  const { t } = useTranslation();
  const c = useConnect('google', (s) => s.google.features.includes('contacts'));
  const g = c.status.data?.google;
  const on = !!g?.features.includes('contacts');
  const st = usePeopleStatus(on);
  const fb = useFreeBusy();

  return (
    <div id="people-to-invite" className="grid gap-3 rounded-control border border-hairline p-4">
      <div className="grid gap-1">
        <p className="flex items-center gap-2 font-medium">
          <Users className="size-4 text-muted-foreground" aria-hidden />
          {t('meetings.people.title')}
        </p>
        <p className="text-sm text-muted-foreground">{t('meetings.people.lede')}</p>
      </div>
      <ErrorAlert error={c.start.error ?? fb.error} />
      {on ? <PeopleProblem problem={st.data?.problem ?? null} fixUrl={st.data?.fixUrl} /> : null}
      {g?.connected ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="min-w-0 truncate">
            {g.account ?? 'Google'}
            <span className="text-muted-foreground"> · {t('meetings.people.sources')}</span>
          </span>
          {on ? (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Check className="size-3.5" aria-hidden />
              {st.data?.problem ? t('meetings.people.allowed') : t('meetings.people.ready')}
            </span>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={c.start.isPending || c.waiting}
              onClick={() => c.start.mutate('contacts')}
            >
              <KeyRound className="size-4" aria-hidden />
              {c.waiting ? t('meetings.add.inviteWaiting') : t('meetings.people.allow')}
            </Button>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t('meetings.people.noGoogle')}</p>
      )}
      {g?.connected ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="min-w-0">
            {t('meetings.findTime.settingsTitle')}
            <span className="block text-xs text-muted-foreground">
              {t('meetings.findTime.settingsLede')}
            </span>
          </span>
          {fb.on ? (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Check className="size-3.5" aria-hidden />
              {t('meetings.people.ready')}
            </span>
          ) : (
            <Button size="sm" variant="outline" disabled={fb.busy} onClick={fb.allow}>
              <KeyRound className="size-4" aria-hidden />
              {fb.waiting ? t('meetings.add.inviteWaiting') : t('meetings.people.allow')}
            </Button>
          )}
        </div>
      ) : null}

      <Advanced summary={t('meetings.people.guide')}>
        <Steps>
          <li>
            <Trans
              i18nKey="meetings.people.p1"
              components={{
                link: (
                  <ExtLink
                    href={inAccount(
                      'https://console.cloud.google.com/apis/library/people.googleapis.com',
                      g?.account,
                    )}
                  />
                ),
              }}
            />
          </li>
          <li>
            <Trans
              i18nKey="meetings.people.p2"
              components={{
                link: (
                  <ExtLink
                    href={inAccount('https://console.cloud.google.com/auth/scopes', g?.account)}
                  />
                ),
              }}
            />
            <div className="mt-1.5 grid gap-1.5">
              {SCOPES.map((s) => (
                <CopyLine key={s} value={s} label="scope" />
              ))}
            </div>
          </li>
          <li>
            <Trans
              i18nKey="meetings.people.p3"
              components={{
                link: (
                  <ExtLink
                    href={inAccount(
                      'https://admin.google.com/ac/directory/directorysettings',
                      g?.account,
                    )}
                  />
                ),
              }}
            />
          </li>
          <li>{t('meetings.people.p4')}</li>
          <li>{t('meetings.people.p5')}</li>
        </Steps>
      </Advanced>
    </div>
  );
}
