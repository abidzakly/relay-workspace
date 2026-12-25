import { useQueryClient } from '@tanstack/react-query';
import { RefreshCw, ScrollText } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Spinner } from '@/components/loading';
import { Button } from '@/components/ui/button';
import {
  fetchRelayBuild,
  relayBuildKey,
  relayRebuildOffer,
  relayUpdateStartable,
  useRelayBuild,
} from '@/lib/relayBuildApi';
import { relayBehindDetail, useRelayUpdateStore } from './RelayUpdate';

/**
 * "Rebuild Relay" over the composer of a Cockpit chat that works in the checkout the running Relay was built from, once a
 * turn leaves the Relay behind (the agent changed code, or fixed a failed rebuild). The buttons open the same dialog
 * as the sidebar pill: "Rebuild Relay" starts at once, "Details" shows the review first.
 */
export function RelayRebuildCard({
  workspaceId,
  working,
}: {
  workspaceId: string;
  working: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useRelayBuild();
  const openStore = useRelayUpdateStore((st) => st.setOpen);
  const openAndStart = useRelayUpdateStore((st) => st.openAndStart);

  // A turn just ended: check again now instead of at the next minute's poll.
  const wasWorking = useRef(working);
  useEffect(() => {
    if (wasWorking.current && !working) {
      void fetchRelayBuild()
        .then((fresh) => qc.setQueryData(relayBuildKey, fresh))
        .catch(() => undefined);
    }
    wasWorking.current = working;
  }, [working, qc]);

  const s = q.data;
  if (!s || !relayRebuildOffer(s, workspaceId, working)) return null;

  const agentOnly = !s.needs.dashboard && !s.needs.pull;
  const agentToo = s.needs.agent && s.agentRestartable;
  const restarts = agentOnly
    ? t('relayBuild.chat.restartsAgent')
    : !s.needs.dashboard
      ? agentToo
        ? t('relayBuild.chat.pullsAgent')
        : t('relayBuild.chat.pulls')
      : agentToo
        ? t('relayBuild.chat.restartsBoth')
        : t('relayBuild.chat.restartsDashboard');
  const canStart = relayUpdateStartable(s);

  return (
    <section
      aria-label={t('relayBuild.chat.aria')}
      className="grid gap-2 rounded-xl border bg-muted/40 px-3 py-2.5 text-xs"
    >
      <div className="flex items-start gap-2">
        {s.job ? (
          <Spinner className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        ) : (
          <RefreshCw className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        )}
        <div className="grid min-w-0 gap-0.5">
          <span className="font-medium text-foreground" role={s.job ? 'status' : undefined}>
            {s.job ? t('relayBuild.chat.running') : t('relayBuild.chat.title')}
          </span>
          {!s.job && (
            <span className="text-muted-foreground">
              {t('relayBuild.chat.behind', { detail: relayBehindDetail(s, t) })} {restarts}
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {s.job ? (
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-xs"
            onClick={() => openStore(true)}
          >
            <ScrollText className="size-3.5" aria-hidden />
            {t('relayBuild.chat.progress')}
          </Button>
        ) : (
          <>
            {canStart && (
              <Button size="sm" className="h-7 px-2.5 text-xs" onClick={openAndStart}>
                {agentOnly
                  ? t('relayBuild.chat.restartAgent')
                  : s.needs.pull
                    ? t('relayBuild.chat.update')
                    : t('relayBuild.chat.rebuild')}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2.5 text-xs"
              onClick={() => openStore(true)}
            >
              {t('relayBuild.chat.details')}
            </Button>
          </>
        )}
      </div>
    </section>
  );
}
