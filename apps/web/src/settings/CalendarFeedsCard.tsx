import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Rss, Trash2 } from 'lucide-react';
import {
  CALENDAR_MAX_FEEDS,
  CalendarFeedUrlSchema,
  type CalendarFeed,
  type GlobalConfigPublic,
} from '@relay/shared';
import { Field } from '@/components/Field';
import { TimeAgo } from '@/components/TimeAgo';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  useAddCalendarFeed,
  useCalendarFeeds,
  useRemoveCalendarFeed,
  useUpdateCalendarFeed,
} from '@/lib/calendarApi';
import { cn } from '@/lib/utils';
import { ErrorAlert, SectionCard } from './SectionCard';

/** Colours a feed can wear on the Meetings page. */
export const FEED_COLORS = ['#3f7be0', '#1f9d74', '#d9822b', '#c2417a', '#7a5cd6', '#5b6b7a'];

/**
 * Calendar feeds: calendars added by their iCal link (Outlook's published calendar, an LMS export, a second Google
 * account's secret address). Read-only; their meetings join Google's on the Meetings page.
 */
export function CalendarFeedsCard({ settings }: { settings: GlobalConfigPublic }) {
  const { t } = useTranslation();
  const feeds = useCalendarFeeds();
  const list = feeds.data ?? [];
  return (
    <SectionCard
      id="calendar-feeds"
      title={t('settings.sections.calendar-feeds')}
      description={t('meetings.feeds.description')}
    >
      {!settings.features.calendar ? (
        <p className="text-sm text-muted-foreground">
          <Trans
            i18nKey="meetings.feeds.off"
            components={{ link: <Link to="/settings#features" /> }}
          />
        </p>
      ) : null}
      <ErrorAlert error={feeds.error ?? null} />
      {list.length === 0 && feeds.isSuccess ? (
        <p className="text-sm text-muted-foreground">{t('meetings.feeds.empty')}</p>
      ) : (
        <ul className="grid gap-3">
          {list.map((f) => (
            <FeedRow key={f.id} feed={f} />
          ))}
        </ul>
      )}
      {list.length < CALENDAR_MAX_FEEDS ? <AddFeed /> : null}
      <HowTo />
    </SectionCard>
  );
}

function ColorPicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (c: string | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <div role="radiogroup" aria-label={t('meetings.feeds.color')} className="flex flex-wrap gap-2">
      {[null, ...FEED_COLORS].map((c) => {
        const on = value === c;
        return (
          <button
            key={c ?? 'none'}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={
              c ? t('meetings.feeds.colorPick', { color: c }) : t('meetings.feeds.colorNone')
            }
            title={c ?? t('meetings.feeds.colorNone')}
            onClick={() => onChange(c)}
            className={cn(
              'size-6 cursor-pointer rounded-full border border-hairline transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              on && 'ring-2 ring-foreground ring-offset-2 ring-offset-background',
              !c &&
                'bg-[repeating-linear-gradient(45deg,transparent,transparent_3px,var(--color-hairline)_3px,var(--color-hairline)_4px)]',
            )}
            style={c ? { backgroundColor: c } : undefined}
          />
        );
      })}
    </div>
  );
}

function AddFeed() {
  const { t } = useTranslation();
  const add = useAddCalendarFeed();
  const [label, setLabel] = useState('');
  const [url, setUrl] = useState('');
  const [color, setColor] = useState<string | null>(FEED_COLORS[0]!);
  const urlOk = CalendarFeedUrlSchema.safeParse(url).success;
  const ready = label.trim() !== '' && urlOk && !add.isPending;

  const submit = () =>
    add.mutate(
      { label: label.trim(), url: url.trim(), color },
      {
        onSuccess: () => {
          setLabel('');
          setUrl('');
        },
      },
    );

  return (
    <form
      className="grid gap-4 rounded-control border border-hairline p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) submit();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Field label={t('meetings.feeds.name')} htmlFor="feed-label">
          <Input
            id="feed-label"
            value={label}
            maxLength={60}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={t('meetings.feeds.namePlaceholder')}
            autoComplete="off"
          />
        </Field>
        <Field
          label={t('meetings.feeds.link')}
          htmlFor="feed-url"
          hint={t('meetings.feeds.linkHint')}
        >
          <Input
            id="feed-url"
            type="password"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={t('meetings.feeds.linkPlaceholder')}
            autoComplete="off"
          />
        </Field>
      </div>
      <div className="grid gap-2">
        <Label>{t('meetings.feeds.color')}</Label>
        <ColorPicker value={color} onChange={setColor} />
      </div>
      <ErrorAlert error={add.error ?? null} />
      <div>
        <Button type="submit" disabled={!ready}>
          <Rss className="size-4" aria-hidden />
          {add.isPending ? t('meetings.feeds.adding') : t('meetings.feeds.add')}
        </Button>
      </div>
    </form>
  );
}

function FeedRow({ feed }: { feed: CalendarFeed }) {
  const { t } = useTranslation();
  const update = useUpdateCalendarFeed();
  const remove = useRemoveCalendarFeed();
  const { confirm, confirmDialog } = useConfirm();
  const [replacing, setReplacing] = useState(false);
  const [url, setUrl] = useState('');
  const urlOk = CalendarFeedUrlSchema.safeParse(url).success;

  const onRemove = async () => {
    const ok = await confirm({
      title: t('meetings.feeds.removeTitle', { name: feed.label }),
      description: t('meetings.feeds.removeBody'),
      confirmLabel: t('meetings.feeds.removeConfirm'),
      destructive: true,
    });
    if (ok) remove.mutate(feed.id);
  };

  return (
    <li className="grid gap-3 rounded-control border border-hairline p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span
          className="size-3 shrink-0 rounded-full border border-hairline"
          style={feed.color ? { backgroundColor: feed.color } : undefined}
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{feed.label}</p>
          <p className="truncate text-xs text-muted-foreground">
            {feed.host}
            {' · '}
            {feed.lastSyncAt ? (
              <>
                {t('meetings.feeds.lastRead')} <TimeAgo at={feed.lastSyncAt} />
                {' · '}
                {t('meetings.feeds.meetings', { count: feed.meetingCount })}
              </>
            ) : (
              t('meetings.feeds.notRead')
            )}
          </p>
        </div>
        <Switch
          checked={feed.enabled}
          disabled={update.isPending}
          aria-label={t('meetings.feeds.show', { name: feed.label })}
          onCheckedChange={(on) => update.mutate({ id: feed.id, patch: { enabled: on } })}
        />
        <Button
          size="icon"
          variant="ghost"
          disabled={remove.isPending}
          aria-label={t('meetings.feeds.remove', { name: feed.label })}
          title={t('meetings.feeds.remove', { name: feed.label })}
          onClick={() => void onRemove()}
        >
          <Trash2 className="size-4" aria-hidden />
        </Button>
      </div>
      {feed.lastError ? <p className="text-sm text-destructive">{feed.lastError}</p> : null}
      <ColorPicker
        value={feed.color}
        onChange={(c) => update.mutate({ id: feed.id, patch: { color: c } })}
      />
      {replacing ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!urlOk) return;
            update.mutate(
              { id: feed.id, patch: { url: url.trim() } },
              {
                onSuccess: () => {
                  setReplacing(false);
                  setUrl('');
                },
              },
            );
          }}
        >
          <Field
            label={t('meetings.feeds.link')}
            htmlFor={`feed-url-${feed.id}`}
            className="min-w-64 flex-1"
          >
            <Input
              id={`feed-url-${feed.id}`}
              type="password"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={t('meetings.feeds.linkPlaceholder')}
              autoComplete="off"
            />
          </Field>
          <Button type="submit" size="sm" disabled={!urlOk || update.isPending}>
            {update.isPending ? t('meetings.feeds.adding') : t('meetings.feeds.saveLink')}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setReplacing(false)}>
            {t('meetings.feeds.cancel')}
          </Button>
        </form>
      ) : (
        <div>
          <Button size="sm" variant="outline" onClick={() => setReplacing(true)}>
            {t('meetings.feeds.replaceLink')}
          </Button>
        </div>
      )}
      <ErrorAlert error={update.error ?? remove.error ?? null} />
      {confirmDialog}
    </li>
  );
}

function HowTo() {
  const { t } = useTranslation();
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">{t('meetings.feeds.how.title')}</summary>
      <ul className="mt-2 grid list-disc gap-1.5 pl-5 text-muted-foreground">
        <li>{t('meetings.feeds.how.outlook')}</li>
        <li>{t('meetings.feeds.how.lms')}</li>
        <li>{t('meetings.feeds.how.google')}</li>
      </ul>
      <p className="mt-2 text-muted-foreground">{t('meetings.feeds.how.note')}</p>
    </details>
  );
}
