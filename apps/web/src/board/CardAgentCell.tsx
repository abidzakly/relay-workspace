import { Bot } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Badge } from '@/components/Badge';
import {
  sessionHref,
  sessionStateKey,
  useCardSessions,
  type SessionStateKey,
} from '@/lib/mrSessions';

const VARIANT: Record<SessionStateKey, 'success' | 'warning' | 'secondary' | 'outline'> = {
  working: 'success',
  needsYou: 'warning',
  done: 'secondary',
  idle: 'outline',
  paused: 'outline',
};

/**
 * The Agent cell of a Board card, next to Notion and GitLab: the state of the newest agent session working on the card,
 * one tap from the Cockpit, and how many more there are.
 */
export function CardAgentCell({ cardId }: { cardId: string }) {
  const { t } = useTranslation();
  const sessions = useCardSessions(cardId);
  const s = sessions[0];
  const more = sessions.slice(1);
  return (
    <div className="bg-card p-2">
      <div className="mb-1 type-micro text-muted-foreground">{t('shell.cardAgent.label')}</div>
      {s ? (
        <div className="flex flex-wrap items-center gap-1">
          <Link
            to={sessionHref(s)}
            className="rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            title={t('shell.cardAgent.open', {
              title: s.title,
              state: t(`shell.cardAgent.state.${sessionStateKey(s)}`),
            })}
          >
            <Badge variant={VARIANT[sessionStateKey(s)]}>
              <Bot aria-hidden />
              {t(`shell.cardAgent.state.${sessionStateKey(s)}`)}
            </Badge>
          </Link>
          {more.length > 0 && (
            <span
              className="text-muted-foreground"
              title={more
                .map((x) => `${x.title} · ${t(`shell.cardAgent.state.${sessionStateKey(x)}`)}`)
                .join('\n')}
            >
              {t('shell.cardAgent.more', { count: more.length })}
            </span>
          )}
        </div>
      ) : (
        <Badge variant="outline">{t('shell.cardAgent.none')}</Badge>
      )}
    </div>
  );
}
