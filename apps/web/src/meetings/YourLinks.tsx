import { CalendarPlus, Check, Copy, ExternalLink, Link2, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MeetLink } from '@relay/shared';
import { TimeAgo } from '@/components/TimeAgo';
import { Button } from '@/components/ui/button';
import { useForgetMeetLink, useMeetLinks } from '@/lib/calendarApi';
import { copyText, useMeetStore } from './meetStore';
import { toastCopied } from '@/components/toast';

const SHOWN = 3;

/**
 * "Your links": the meeting links made in Relay, newest first, so a link from last week is one click away. Forgetting
 * one only removes it here; the room stays at Google or Microsoft.
 */
export function YourLinks() {
  const { t } = useTranslation();
  const q = useMeetLinks();
  const [all, setAll] = useState(false);
  const links = q.data?.links ?? [];
  if (links.length === 0) return null;
  const shown = all ? links : links.slice(0, SHOWN);
  return (
    <section aria-labelledby="your-links" className="grid gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="your-links" className="type-micro text-muted-foreground">
          {t('meetings.make.yourLinks')}
        </h2>
        {links.length > SHOWN ? (
          <button
            type="button"
            className="text-xs text-muted-foreground hover:text-foreground"
            onClick={() => setAll((v) => !v)}
          >
            {all
              ? t('meetings.make.showLess')
              : t('meetings.make.showAll', { count: links.length })}
          </button>
        ) : null}
      </div>
      <ul className="grid gap-1.5">
        {shown.map((l) => (
          <LinkRow key={l.id} link={l} />
        ))}
      </ul>
    </section>
  );
}

function LinkRow({ link }: { link: MeetLink }) {
  const { t } = useTranslation();
  const forget = useForgetMeetLink();
  const openSchedule = useMeetStore((s) => s.openSchedule);
  const [copied, setCopied] = useState(false);
  const service = t(`meetings.make.provider.${link.provider}`);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-control border border-hairline px-3 py-2">
      <Link2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate text-sm text-foreground">
          {link.name ?? t('meetings.make.unnamed')}
        </span>
        <span className="truncate text-xs text-muted-foreground">
          <span className="font-mono">{link.code ?? link.uri.replace(/^https:\/\//, '')}</span>
          {' · '}
          {service}
          {' · '}
          <TimeAgo at={link.createdAt} />
        </span>
      </div>
      <div className="flex items-center gap-1">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label={t('meetings.make.copy')}
          title={t('meetings.make.copy')}
          onClick={() =>
            void copyText(link.uri).then(() => {
              setCopied(true);
              toastCopied();
              setTimeout(() => setCopied(false), 1_500);
            })
          }
        >
          {copied ? (
            <Check className="size-4" aria-hidden />
          ) : (
            <Copy className="size-4" aria-hidden />
          )}
        </Button>
        <Button asChild size="sm" variant="ghost" title={t('meetings.make.join')}>
          <a
            href={link.uri}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t('meetings.make.join')}
          >
            <ExternalLink className="size-4" aria-hidden />
          </a>
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label={t('meetings.make.scheduleWith')}
          title={t('meetings.make.scheduleWith')}
          onClick={() =>
            openSchedule({ joinUrl: link.uri, ...(link.name ? { title: link.name } : {}) })
          }
        >
          <CalendarPlus className="size-4" aria-hidden />
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={forget.isPending}
          aria-label={t('meetings.make.forget')}
          title={t('meetings.make.yourLinksHint', { service })}
          onClick={() => forget.mutate(link.id)}
        >
          <X className="size-4" aria-hidden />
        </Button>
      </div>
    </li>
  );
}
