import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { CalendarCheck, ChevronDown, ChevronUp, Trash2, UserPlus } from 'lucide-react';
import {
  CALENDAR_MAX_ACCOUNTS,
  type CalendarAccount,
  type GlobalConfigPublic,
} from '@relay/shared';
import { TimeAgo } from '@/components/TimeAgo';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  useAccountCalendars,
  useCalendarAccounts,
  useConnectCalendarAccount,
  useRemoveCalendarAccount,
  useUpdateCalendarAccount,
} from '@/lib/calendarApi';
import { FEED_COLORS } from './CalendarFeedsCard';
import { ErrorAlert, SectionCard } from './SectionCard';
import { cn } from '@/lib/utils';

/**
 * More Google accounts for Meetings (a campus account next to a work one). Each signs in on its own; its calendars
 * are picked here. One you allow saving to shows up under "Save to" when you add a meeting.
 */
export function CalendarAccountsCard({ settings }: { settings: GlobalConfigPublic }) {
  const { t } = useTranslation();
  const accounts = useCalendarAccounts();
  const connect = useConnectCalendarAccount();
  const [write, setWrite] = useState(false);
  const list = accounts.data?.accounts ?? [];
  const providers = accounts.data?.providers;

  const open = (body: {
    provider?: 'google' | 'microsoft';
    write: boolean;
    meet?: boolean;
    accountId?: string;
  }) => connect.mutate(body, { onSuccess: ({ url }) => window.open(url, '_blank', 'noopener') });

  return (
    <SectionCard
      id="calendar-accounts"
      title={t('settings.sections.calendar-accounts')}
      description={t('meetings.accounts.description')}
    >
      {!settings.features.calendar ? (
        <p className="text-sm text-muted-foreground">
          <Trans
            i18nKey="meetings.feeds.off"
            components={{ link: <Link to="/settings#features" /> }}
          />
        </p>
      ) : null}
      <ErrorAlert error={accounts.error ?? null} />
      {list.length === 0 && accounts.isSuccess ? (
        <p className="text-sm text-muted-foreground">{t('meetings.accounts.empty')}</p>
      ) : (
        <ul className="grid gap-3">
          {list.map((a) => (
            <AccountRow
              key={a.id}
              account={a}
              onAllowSaving={() => open({ provider: a.provider, write: true, accountId: a.id })}
              onAllowLinks={() =>
                open({ provider: a.provider, write: a.writable, meet: true, accountId: a.id })
              }
            />
          ))}
        </ul>
      )}
      {list.length < CALENDAR_MAX_ACCOUNTS ? (
        <div className="grid gap-3 rounded-control border border-hairline p-4">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="account-write" className="grid gap-0.5">
              <span>{t('meetings.accounts.write')}</span>
              <span className="text-xs font-normal text-muted-foreground">
                {t('meetings.accounts.writeHint')}
              </span>
            </Label>
            <Switch id="account-write" checked={write} onCheckedChange={setWrite} />
          </div>
          <ErrorAlert error={connect.error ?? null} />
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={connect.isPending || providers?.google === false}
              onClick={() => open({ provider: 'google', write })}
            >
              <UserPlus className="size-4" aria-hidden />
              {t('meetings.accounts.add')}
            </Button>
            <Button
              variant="outline"
              disabled={connect.isPending || providers?.microsoft === false}
              onClick={() => open({ provider: 'microsoft', write })}
            >
              <UserPlus className="size-4" aria-hidden />
              {t('meetings.accounts.addMicrosoft')}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t('meetings.accounts.addHint')}</p>
          <p className="text-xs text-muted-foreground">
            {providers?.microsoft
              ? t('meetings.accounts.microsoftNote')
              : t('meetings.accounts.microsoftSetup')}
          </p>
          {providers?.microsoftRedirectUri ? (
            <p className="text-xs text-muted-foreground">
              {t('meetings.accounts.redirect')}{' '}
              <code className="font-mono select-all">{providers.microsoftRedirectUri}</code>
            </p>
          ) : null}
        </div>
      ) : null}
    </SectionCard>
  );
}

function AccountRow({
  account: a,
  onAllowSaving,
  onAllowLinks,
}: {
  account: CalendarAccount;
  onAllowSaving: () => void;
  onAllowLinks: () => void;
}) {
  const { t } = useTranslation();
  const update = useUpdateCalendarAccount();
  const remove = useRemoveCalendarAccount();
  const { confirm, confirmDialog } = useConfirm();
  const [picking, setPicking] = useState(false);
  const provider = t(`meetings.provider.${a.provider}`);
  const name = a.email ?? provider;

  const onRemove = async () => {
    const ok = await confirm({
      title: t('meetings.accounts.removeTitle', { name }),
      description: t('meetings.accounts.removeBody'),
      confirmLabel: t('meetings.accounts.removeConfirm'),
      destructive: true,
    });
    if (ok) remove.mutate(a.id);
  };

  return (
    <li className="grid gap-3 rounded-control border border-hairline p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span
          className="size-3 shrink-0 rounded-full border border-hairline"
          style={a.color ? { backgroundColor: a.color } : undefined}
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">
            {t('meetings.add.targetAccount', { account: name, provider })}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {a.lastSyncAt ? (
              <>
                {t('meetings.feeds.lastRead')} <TimeAgo at={a.lastSyncAt} />
                {' · '}
                {t('meetings.feeds.meetings', { count: a.meetingCount })}
              </>
            ) : (
              t('meetings.feeds.notRead')
            )}
            {' · '}
            {a.writable ? t('meetings.accounts.canSave') : t('meetings.accounts.readOnly')}
            {a.canMeet ? ` · ${t('meetings.links.ready')}` : ''}
          </p>
        </div>
        <Button
          size="icon"
          variant="ghost"
          disabled={remove.isPending}
          aria-label={t('meetings.accounts.remove', { name })}
          title={t('meetings.accounts.remove', { name })}
          onClick={() => void onRemove()}
        >
          <Trash2 className="size-4" aria-hidden />
        </Button>
      </div>
      {a.lastError ? <p className="text-sm text-destructive">{a.lastError}</p> : null}
      <div
        role="radiogroup"
        aria-label={t('meetings.feeds.color')}
        className="flex flex-wrap gap-2"
      >
        {[null, ...FEED_COLORS].map((c) => (
          <button
            key={c ?? 'none'}
            type="button"
            role="radio"
            aria-checked={a.color === c}
            aria-label={
              c ? t('meetings.feeds.colorPick', { color: c }) : t('meetings.feeds.colorNone')
            }
            title={c ?? t('meetings.feeds.colorNone')}
            onClick={() => update.mutate({ id: a.id, patch: { color: c } })}
            className={cn(
              'size-6 cursor-pointer rounded-full border border-hairline transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              a.color === c && 'ring-2 ring-foreground ring-offset-2 ring-offset-background',
              !c &&
                'bg-[repeating-linear-gradient(45deg,transparent,transparent_3px,var(--color-hairline)_3px,var(--color-hairline)_4px)]',
            )}
            style={c ? { backgroundColor: c } : undefined}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => setPicking((v) => !v)}>
          {picking ? (
            <ChevronUp className="size-4" aria-hidden />
          ) : (
            <ChevronDown className="size-4" aria-hidden />
          )}
          {t('meetings.accounts.calendars', { count: a.calendarIds.length })}
        </Button>
        {!a.canMeet ? (
          <Button size="sm" variant="outline" onClick={onAllowLinks}>
            {t('meetings.links.allow', {
              service: t(`meetings.make.provider.${a.provider === 'google' ? 'meet' : 'teams'}`),
            })}
          </Button>
        ) : null}
        {!a.writable ? (
          <Button size="sm" variant="outline" onClick={onAllowSaving}>
            <CalendarCheck className="size-4" aria-hidden />
            {t('meetings.accounts.allowSaving')}
          </Button>
        ) : null}
      </div>
      {picking ? <CalendarPicker account={a} /> : null}
      <ErrorAlert error={update.error ?? remove.error ?? null} />
      {confirmDialog}
    </li>
  );
}

function CalendarPicker({ account: a }: { account: CalendarAccount }) {
  const { t } = useTranslation();
  const cals = useAccountCalendars(a.id, true);
  const update = useUpdateCalendarAccount();
  const chosen = new Set(a.calendarIds);
  const primaryId = cals.data?.calendars.find((c) => c.primary)?.id;
  const isOn = (id: string) => chosen.has(id) || (id === primaryId && chosen.has('primary'));

  const toggle = (id: string, on: boolean) => {
    const next = new Set([...chosen].map((c) => (c === 'primary' && primaryId ? primaryId : c)));
    if (on) next.add(id);
    else next.delete(id);
    if (next.size === 0) return;
    update.mutate({ id: a.id, patch: { calendarIds: [...next] } });
  };

  if (cals.isPending) {
    return <p className="text-sm text-muted-foreground">{t('meetings.accounts.loading')}</p>;
  }
  return (
    <div className="grid gap-2">
      <ErrorAlert error={cals.error ?? null} />
      <ul className="grid gap-2">
        {(cals.data?.calendars ?? []).map((c) => (
          <li key={c.id} className="flex items-center gap-3">
            <span
              className="size-2.5 shrink-0 rounded-full"
              style={c.color ? { backgroundColor: c.color } : undefined}
              aria-hidden
            />
            <span className="min-w-0 flex-1 truncate text-sm">{c.summary}</span>
            <Switch
              checked={isOn(c.id)}
              disabled={update.isPending || (isOn(c.id) && chosen.size === 1)}
              aria-label={t('meetings.feeds.show', { name: c.summary })}
              onCheckedChange={(on) => toggle(c.id, on)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
