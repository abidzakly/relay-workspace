import type { SessionView } from '@/lib/sessionApi';
import { AgentView } from './AgentView';
import { LogAiHelp, useLogScan } from './LogAiHelp';

/** A web dev server in the Cockpit's Terminal tab: its terminal, with the log's AI help above it. */
export function WebRunLog({ s, returnTo }: { s: SessionView; returnTo?: string | null }) {
  const scan = useLogScan(s);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <LogAiHelp s={s} scan={scan} />
      <AgentView s={s} returnTo={returnTo} onOutput={scan.onOutput} onStop={scan.stopped} />
    </div>
  );
}
