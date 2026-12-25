import { ArrowLeft, ArrowRight, Undo2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/loading';
import { describeError } from '@/lib/api';
import { sessionHref } from '@/lib/mrSessions';
import { useSessions, useSplitBack, type SessionView } from '@/lib/sessionApi';
import { partsOf } from './sessionParts';

type Ref = { id: string; title: string };

/**
 * A session the work moved on from (`to`): it takes no more messages, so this stands where its composer was and
 * links to the session that continues it. A session that continues another (`from`) links back to it. Either side
 * can "go back": the work returns to the earlier session, which takes messages again. A session the user went back
 * from (`s.wentBack`) links to the earlier one and is kept to read. `cameBack`: the work came back here.
 */
export function ContinuedBanner({
  s,
  to,
  from,
  cameBack,
}: {
  s: Pick<SessionView, 'id' | 'workspaceId' | 'wentBack'>;
  to?: Ref;
  from?: Ref;
  cameBack?: Ref;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const back = useSplitBack(s.id);
  // Every part keeps the work's name, so the links name the part ("Part 2"), else the title.
  const all = useSessions().data;
  const parts = all ? partsOf(all) : null;
  const named = (r: Ref): Ref => {
    const n = parts?.get(r.id)?.n;
    return n ? { ...r, title: t('cockpit.parts.short', { n }) } : r;
  };
  to = to && named(to);
  from = from && named(from);
  cameBack = cameBack && named(cameBack);
  const href = (r: Ref) => sessionHref({ id: r.id, workspaceId: s.workspaceId });
  const goBack = (earlier: Ref | null) =>
    back.mutate(undefined, {
      onSuccess: () => {
        if (earlier) void navigate(href(earlier));
      },
    });
  const backError = back.error && (
    <p role="alert" className="text-xs text-destructive">
      {describeError(back.error)}
    </p>
  );

  if (cameBack) {
    return (
      <div className="grid gap-1 text-xs text-muted-foreground">
        <Link
          to={href(cameBack)}
          className="flex min-w-0 items-center gap-1.5 hover:text-foreground focus-visible:underline focus-visible:outline-none"
        >
          <Undo2 className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">
            {t('cockpit.split.cameBackFrom', { title: cameBack.title })}
          </span>
        </Link>
        <p>{t('cockpit.split.cameBackHint')}</p>
      </div>
    );
  }

  if (from) {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <Link
          to={href(from)}
          className="flex min-w-0 items-center gap-1.5 hover:text-foreground focus-visible:underline focus-visible:outline-none"
        >
          <ArrowLeft className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">
            {t('cockpit.split.continuedFrom', { title: from.title })}
          </span>
        </Link>
        {!s.wentBack && (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
            disabled={back.isPending}
            title={t('cockpit.split.goBackTitle', { title: from.title })}
            onClick={() => goBack(from)}
          >
            {back.isPending ? (
              <Spinner className="size-3.5" aria-hidden />
            ) : (
              <Undo2 className="size-3.5" aria-hidden />
            )}{' '}
            {t('cockpit.split.goBackTo', { title: from.title })}
          </Button>
        )}
        {backError}
      </div>
    );
  }

  if (!to) return null;
  return (
    <div className="grid gap-1.5 rounded-surface border bg-muted/40 px-4 py-3 text-sm">
      <p className="text-muted-foreground">
        {s.wentBack ? t('cockpit.split.wentBackHint') : t('cockpit.split.continuedInHint')}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to={href(to)}
          className="flex min-w-0 items-center gap-1.5 font-medium text-foreground hover:underline focus-visible:underline focus-visible:outline-none"
        >
          <span className="truncate">
            {s.wentBack
              ? t('cockpit.split.wentBackTo', { title: to.title })
              : t('cockpit.split.continuedIn', { title: to.title })}
          </span>
          <ArrowRight className="size-4 shrink-0" aria-hidden />
        </Link>
        {!s.wentBack && (
          <Button
            size="sm"
            variant="outline"
            disabled={back.isPending}
            title={t('cockpit.split.goBackHereTitle', { title: to.title })}
            onClick={() => goBack(null)}
          >
            {back.isPending ? (
              <Spinner className="size-4" aria-hidden />
            ) : (
              <Undo2 className="size-4" aria-hidden />
            )}{' '}
            {t('cockpit.split.goBackHere')}
          </Button>
        )}
      </div>
      {backError}
    </div>
  );
}
