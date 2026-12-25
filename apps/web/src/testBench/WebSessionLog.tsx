import { Square } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { useKillSession, type SessionView } from '@/lib/sessionApi';
import { Spinner } from '@/components/loading';
import type { BenchRef } from '@/lib/appLogApi';
import { LogAiHelp, useLogScan } from '@/cockpit/LogAiHelp';

const Terminal = lazy(() => import('@/components/term/Terminal'));

/** The log of a web dev server (install, then the script's output), with Stop. No hot-reload keys: it reloads itself. */
export function WebSessionLog({ s, bench }: { s: SessionView; bench?: BenchRef | null }) {
  const { t } = useTranslation();
  const kill = useKillSession();
  const scan = useLogScan(s);
  const exited = s.state === 'exited';
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{s.title}</span>
        {!exited && (
          <Button
            size="sm"
            variant="outline"
            disabled={kill.isPending}
            onClick={() => {
              scan.stopped();
              kill.mutate(s.id);
            }}
          >
            <Square className="size-4" /> {t('testBench.web.stop')}
          </Button>
        )}
      </div>
      <LogAiHelp s={s} scan={scan} bench={bench} />
      <div className="flex min-h-0 flex-1 flex-col">
        <Suspense fallback={<Spinner className="size-5" />}>
          <Terminal sessionId={s.id} fontSize={11} onOutput={scan.onOutput} />
        </Suspense>
      </div>
    </div>
  );
}
