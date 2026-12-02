import { ArrowRight, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';

/** The card's agent session that refused a start (`card_session_running`). */
export interface RunningCardSession {
  sessionId: string;
  workspaceId: string;
  startedAt: number;
}

/** The running session a start error names, or null for any other error. */
export function runningCardSession(e: unknown): RunningCardSession | null {
  if (!(e instanceof ApiError) || e.code !== 'card_session_running') return null;
  const d = e.details as Partial<RunningCardSession> | undefined;
  if (!d?.sessionId || !d.workspaceId) return null;
  return { sessionId: d.sessionId, workspaceId: d.workspaceId, startedAt: d.startedAt ?? 0 };
}

/** Where Cockpit opens that session. */
export const sessionHref = (s: RunningCardSession) =>
  `/cockpit?ws=${encodeURIComponent(s.workspaceId)}&session=${encodeURIComponent(s.sessionId)}&tab=agent`;

/**
 * Asked when the card already has an agent at work: stop it and start this one, or keep it and go to it. Used by the
 * single and the bulk Start dialogs.
 */
export function RunningSessionPrompt({
  session,
  disabled,
  onReplace,
  onGoTo,
  onCancel,
  cancelLabel,
}: {
  session: RunningCardSession;
  disabled: boolean;
  onReplace: () => void;
  onGoTo: () => void;
  onCancel: () => void;
  cancelLabel?: string;
}) {
  const { t } = useTranslation();
  const since = session.startedAt
    ? new Date(session.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null;
  return (
    <section
      role="group"
      aria-label={t('cockpit.runningSession.title')}
      className="grid min-w-0 gap-2 rounded-xl border border-destructive/40 p-3"
    >
      <div className="min-w-0">
        <h3 className="text-sm font-medium">{t('cockpit.runningSession.title')}</h3>
        <p className="text-xs text-muted-foreground">
          {since
            ? t('cockpit.runningSession.bodySince', { time: since })
            : t('cockpit.runningSession.body')}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          className="flex-1"
          disabled={disabled}
          onClick={onGoTo}
        >
          <ArrowRight className="size-4" />
          {t('cockpit.runningSession.goTo')}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="flex-1 text-destructive"
          disabled={disabled}
          onClick={onReplace}
        >
          <RotateCcw className="size-4" />
          {t('cockpit.runningSession.replace')}
        </Button>
        <Button type="button" variant="ghost" disabled={disabled} onClick={onCancel}>
          {cancelLabel ?? t('cockpit.runningSession.cancel')}
        </Button>
      </div>
    </section>
  );
}
