import { Check, KeyRound, Video } from 'lucide-react';
import { Trans, useTranslation } from 'react-i18next';
import type { MeetLinkMaker } from '@relay/shared';
import { Button } from '@/components/ui/button';
import { useConnectCalendarAccount, useMeetLinks } from '@/lib/calendarApi';
import { useConnect } from '@/lib/oauthApi';
import { inAccount } from './googleLink';
import { ErrorAlert } from './SectionCard';
import { Advanced, CopyLine, ExtLink, Steps } from './SetupGuide';

const MEET_SCOPE = 'https://www.googleapis.com/auth/meetings.space.created';
/** Optional: read the transcripts of your Meet calls for their follow-up (asked from the follow-up). */
const TRANSCRIPTS_SCOPE = 'https://www.googleapis.com/auth/meetings.space.readonly';
const TEAMS_SCOPE = 'OnlineMeetings.ReadWrite';

/**
 * Meeting links ("Create a link for later", "Start an instant meeting"): which accounts can make them, a one-click
 * Allow for each that cannot yet, and the full setup for whoever runs Relay, every step linked to its console page.
 */
export function MeetLinksSetup() {
  const { t } = useTranslation();
  const q = useMeetLinks();
  const makers = q.data?.makers ?? [];
  const main = useConnect('google', (s) => s.google.features.includes('meet'));
  const extra = useConnectCalendarAccount();

  const allow = (m: MeetLinkMaker) => {
    if (m.accountId === null) {
      main.start.mutate('meet');
      return;
    }
    extra.mutate(
      {
        provider: m.provider === 'meet' ? 'google' : 'microsoft',
        accountId: m.accountId,
        meet: true,
      },
      { onSuccess: ({ url }) => window.open(url, '_blank', 'noopener') },
    );
  };

  return (
    <div id="meeting-links" className="grid gap-3 rounded-control border border-hairline p-4">
      <div className="grid gap-1">
        <p className="flex items-center gap-2 font-medium">
          <Video className="size-4 text-muted-foreground" aria-hidden />
          {t('meetings.links.title')}
        </p>
        <p className="text-sm text-muted-foreground">{t('meetings.links.lede')}</p>
      </div>
      <ErrorAlert error={q.error ?? main.start.error ?? extra.error ?? null} />
      {makers.length === 0 && q.isSuccess ? (
        <p className="text-sm text-muted-foreground">{t('meetings.links.none')}</p>
      ) : (
        <ul className="grid gap-2">
          {makers.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="min-w-0 truncate">
                {m.account ?? t(`meetings.make.provider.${m.provider}`)}
                <span className="text-muted-foreground">
                  {' · '}
                  {t(`meetings.make.provider.${m.provider}`)}
                  {m.accountId === null ? ` · ${t('meetings.links.mainSignIn')}` : ''}
                </span>
              </span>
              {m.ready ? (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <Check className="size-3.5" aria-hidden />
                  {t('meetings.links.ready')}
                </span>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={main.start.isPending || extra.isPending}
                  onClick={() => allow(m)}
                >
                  <KeyRound className="size-4" aria-hidden />
                  {t('meetings.links.allow', {
                    service: t(`meetings.make.provider.${m.provider}`),
                  })}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {main.waiting ? (
        <p className="text-xs text-muted-foreground" role="status">
          {t('meetings.make.waiting')}
        </p>
      ) : null}

      <Advanced summary={t('meetings.links.guideGoogle')}>
        <Steps>
          <li>
            <Trans
              i18nKey="meetings.links.g1"
              components={{
                link: (
                  <ExtLink
                    href={inAccount(
                      'https://console.cloud.google.com/apis/library/meet.googleapis.com',
                      main.status.data?.google.account,
                    )}
                  />
                ),
              }}
            />
          </li>
          <li>
            <Trans
              i18nKey="meetings.links.g2"
              components={{
                link: (
                  <ExtLink
                    href={inAccount(
                      'https://console.cloud.google.com/auth/scopes',
                      main.status.data?.google.account,
                    )}
                  />
                ),
              }}
            />
            <div className="mt-1.5">
              <CopyLine value={MEET_SCOPE} label="scope" />
              <CopyLine value={TRANSCRIPTS_SCOPE} label="scope" />
            </div>
          </li>
          <li>
            <Trans
              i18nKey="meetings.links.g3"
              components={{
                link: (
                  <ExtLink
                    href={inAccount(
                      'https://console.cloud.google.com/auth/audience',
                      main.status.data?.google.account,
                    )}
                  />
                ),
              }}
            />
          </li>
          <li>{t('meetings.links.g4')}</li>
          <li>
            <Trans
              i18nKey="meetings.links.g5"
              components={{
                link: (
                  <ExtLink
                    href={inAccount(
                      'https://admin.google.com/ac/appslist/core',
                      main.status.data?.google.account,
                    )}
                  />
                ),
              }}
            />
          </li>
        </Steps>
      </Advanced>
      <Advanced summary={t('meetings.links.guideMicrosoft')}>
        <Steps>
          <li>
            <Trans
              i18nKey="meetings.links.m1"
              components={{
                link: (
                  <ExtLink href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade" />
                ),
              }}
            />
            <div className="mt-1.5">
              <CopyLine value={TEAMS_SCOPE} label="permission" />
            </div>
          </li>
          <li>{t('meetings.links.m2')}</li>
          <li>{t('meetings.links.m3')}</li>
        </Steps>
      </Advanced>
      <Advanced summary={t('meetings.links.troubleTitle')}>
        <ul className="grid list-disc gap-1.5 pl-5 text-sm text-muted-foreground">
          <li>{t('meetings.links.t1')}</li>
          <li>{t('meetings.links.t2')}</li>
          <li>{t('meetings.links.t3')}</li>
          <li>{t('meetings.links.t4')}</li>
          <li>{t('meetings.links.t5')}</li>
        </ul>
      </Advanced>
    </div>
  );
}
