import { Bot, RefreshCw } from 'lucide-react';
import { create } from 'zustand';
import { useTranslation } from 'react-i18next';
import {
  ENGINE_LABELS,
  ENGINE_ORDER,
  type AiEngineStatus,
  type ConnectionTestResult,
} from '@relay/shared';
import { ConnectionChecklist } from '@/components/ConnectionChecklist';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { describeError } from '@/lib/api';
import { useAiEngines, useAiStatus, useAiUsage, useTestAi } from '@/lib/cockpitApi';
import { cn } from '@/lib/utils';
import { Spinner } from '@/components/loading';
import { tightest, UsageDialog, useUsageStore } from '@/components/usage/UsageDialog';
import { leftPct, toneVar, useWindowLabel } from '@/components/usage/usageView';

/** One dialog for the whole app (mounted in `Layout`); the sidebar, the HUD, Settings and the palette open it. */
const LAST_KEY = 'ai-check:last';

function loadLast(): ConnectionTestResult | null {
  try {
    const raw = localStorage.getItem(LAST_KEY);
    return raw ? (JSON.parse(raw) as ConnectionTestResult) : null;
  } catch {
    return null;
  }
}

/** `last` is the previous test result: reopening the dialog shows it; only "Check again" runs a new test. */
export const useAiCheckStore = create<{
  open: boolean;
  setOpen: (v: boolean) => void;
  last: ConnectionTestResult | null;
  setLast: (r: ConnectionTestResult) => void;
}>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
  last: loadLast(),
  setLast: (last) => {
    try {
      localStorage.setItem(LAST_KEY, JSON.stringify(last));
    } catch {
      /* storage unavailable: keep it in memory only */
    }
    set({ last });
  },
}));

const ENGINE: Record<AiEngineStatus['engine'], { label: string; tone: string; hint: string }> = {
  claude_cli: { label: 'Claude', tone: 'text-success', hint: 'Claude CLI answers AI actions.' },
  anthropic_api: {
    label: 'Claude API',
    tone: 'text-success',
    hint: 'The Anthropic API answers AI actions.',
  },
  cursor_cli: {
    label: 'Cursor',
    tone: 'text-warning',
    hint: 'Claude is not available: Cursor answers AI actions.',
  },
  codex_cli: {
    label: 'Codex',
    tone: 'text-warning',
    hint: 'Claude is not available: Codex answers AI actions.',
  },
  antigravity_cli: {
    label: 'Antigravity',
    tone: 'text-warning',
    hint: 'Claude and Cursor are not available: Antigravity answers AI actions.',
  },
  hermes_cli: {
    label: 'Hermes',
    tone: 'text-warning',
    hint: 'Claude is not available: Hermes answers AI actions.',
  },
  zai_api: { label: 'GLM', tone: 'text-warning', hint: 'GLM answers AI actions.' },
  deepseek_api: { label: 'DeepSeek', tone: 'text-warning', hint: 'DeepSeek answers AI actions.' },
  compat_api: {
    label: 'Custom API',
    tone: 'text-warning',
    hint: 'Your custom API answers AI actions.',
  },
  none: { label: 'AI off', tone: 'text-destructive', hint: 'No AI engine is available.' },
};

/**
 * Opens the usage limits (the connection check is one click further, inside). Icon always; the engine name and a
 * meter of its tightest window too unless `compact`; compact shows a dot once the plan runs low. Never colour only:
 * the label says how much is left.
 */
export function AiStatusButton({
  compact = false,
  className,
}: {
  compact?: boolean;
  className?: string;
}) {
  const status = useAiStatus();
  const setOpen = useUsageStore((s) => s.setOpen);
  const { t } = useTranslation();
  const engine = status.data?.engine;
  const usage = useAiUsage();
  const windowLabel = useWindowLabel();
  const row = usage.data?.engines.find((u) => u.engine === engine && u.state === 'ok');
  const lead = row ? tightest(row) : null;
  const glance = lead
    ? t('usage.meterLabel', { engine: '', window: windowLabel(lead.id), pct: leftPct(lead) }).trim()
    : null;
  const view = engine
    ? {
        tone: ENGINE[engine].tone,
        label: t(`shell.ai.${engine}` as const),
        hint: t(`shell.ai.${engine}Hint` as const),
      }
    : {
        label: t('shell.ai.checking'),
        tone: 'text-muted-foreground',
        hint: t('shell.ai.checkingHint'),
      };
  return (
    <Button
      variant="ghost"
      size={compact ? 'icon' : 'sm'}
      className={cn(
        !compact && 'h-auto justify-start gap-1.5 px-1 py-1 text-xs',
        view.tone,
        className,
      )}
      title={[t('shell.ai.title', { hint: view.hint }), glance].filter(Boolean).join(' ')}
      aria-label={[t('shell.ai.label', { label: view.label }), glance].filter(Boolean).join('. ')}
      onClick={() => setOpen(true)}
    >
      <span className="relative">
        <Bot aria-hidden="true" className={compact ? undefined : 'size-3.5'} />
        {compact && lead && lead.usedPct >= 70 ? (
          <span
            aria-hidden
            className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full ring-2 ring-background"
            style={{ backgroundColor: toneVar(lead.usedPct) }}
          />
        ) : null}
      </span>
      {compact ? null : <span>{view.label}</span>}
      {!compact && lead ? (
        <span aria-hidden className="flex items-center gap-1.5 pl-0.5">
          <span className="h-px w-8 bg-foreground/20">
            <span
              className="block h-full motion-safe:transition-[width] motion-safe:duration-700"
              style={{ width: `${leftPct(lead)}%`, backgroundColor: toneVar(lead.usedPct) }}
            />
          </span>
          <span className="type-micro text-muted-foreground tabular-nums">{leftPct(lead)}%</span>
        </span>
      ) : null}
    </Button>
  );
}

/** Shows the previous result; only "Check again" runs a new test. */
export function AiCheckDialog() {
  const open = useAiCheckStore((s) => s.open);
  const setOpen = useAiCheckStore((s) => s.setOpen);
  const last = useAiCheckStore((s) => s.last);
  const setLast = useAiCheckStore((s) => s.setLast);
  const test = useTestAi();
  const run = () => test.mutate(undefined, { onSuccess: setLast });
  const result = test.data ?? last;
  const { t } = useTranslation();
  const engines = useAiEngines();
  return (
    <>
      {/* Mounted here so every page that mounts the connection check also has the usage dialog it is opened from. */}
      <UsageDialog />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>AI connection</DialogTitle>
            <DialogDescription>
              {t('shell.ai.checkDescription', {
                order: (
                  engines.data?.filter((e) => e.available && e.on).map((e) => e.engine) ??
                  ENGINE_ORDER
                )
                  .map((e) => ENGINE_LABELS[e])
                  .join(' → '),
              })}
            </DialogDescription>
          </DialogHeader>
          {test.isPending ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <Spinner className="size-4" aria-hidden="true" />
              {t('shell.ai.checkTesting')}
            </p>
          ) : null}
          {test.isError ? (
            <p className="text-sm text-destructive" role="alert">
              {describeError(test.error)}
            </p>
          ) : null}
          {result ? (
            <ConnectionChecklist result={result} />
          ) : test.isPending ? null : (
            <p className="text-sm text-muted-foreground">Not checked yet.</p>
          )}
          <Button variant="outline" onClick={run} disabled={test.isPending}>
            <RefreshCw aria-hidden="true" />
            {result ? 'Check again' : 'Check now'}
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
