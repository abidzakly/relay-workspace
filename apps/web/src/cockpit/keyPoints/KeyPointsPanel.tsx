import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  CircleCheck,
  CircleDot,
  Hash,
  Lightbulb,
  MessageSquareQuote,
  Sparkles,
  X,
} from 'lucide-react';
import {
  KEY_POINT_KINDS,
  type KeyPoint,
  type KeyPointKind,
  type KeyPointTurn,
  type KeyPointsView,
} from '@relay/shared';
import { AiInfo } from '@/components/AiInfo';
import { Markdown } from '@/components/Markdown';
import { Spinner } from '@/components/loading';
import { Switch } from '@/components/ui/switch';
import { describeError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useKeyPointSummary, useKeyPointsView, useToggleKeyPoints } from './keyPointsApi';
import { PlanList } from './PlanList';

export const KIND_ICON: Record<KeyPointKind, typeof Hash> = {
  topic: Hash,
  decision: CircleCheck,
  open: CircleDot,
  finding: Lightbulb,
};

export const KIND_TONE: Record<KeyPointKind, string> = {
  topic: 'text-primary',
  decision: 'text-success',
  open: 'text-warning',
  finding: 'text-emphasis',
};

export function TurnRange({ point }: { point: Pick<KeyPoint, 'turnFrom' | 'turnTo'> }) {
  const { t } = useTranslation();
  return (
    <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
      {point.turnTo > point.turnFrom
        ? t('chatView.keyPoints.turnsRange', { from: point.turnFrom, to: point.turnTo })
        : t('chatView.keyPoints.turns', { from: point.turnFrom })}
    </span>
  );
}

/** A point's line: the kind icon, the title (AI output, shown as written) and its turns. */
export function PointLine({ point, active }: { point: KeyPoint; active?: boolean }) {
  const { t } = useTranslation();
  const Icon = KIND_ICON[point.kind];
  return (
    <span className="flex min-w-0 items-start gap-2">
      <Icon
        className={cn('mt-0.5 size-3.5 shrink-0', KIND_TONE[point.kind])}
        aria-label={t(`chatView.keyPoints.kind.${point.kind}`)}
      />
      <span
        className={cn(
          'min-w-0 flex-1 text-sm leading-snug',
          active ? 'font-medium text-foreground' : 'text-foreground/85',
        )}
      >
        {point.title}
      </span>
      <TurnRange point={point} />
    </span>
  );
}

/**
 * The chat's key points: beside the chat on a wide screen (`docked`), over it on a narrow one. Picking a point jumps
 * to its turns and opens its actions: sum it up, quote it in the message box, or carry it into a new part.
 */
export function KeyPointsPanel({
  sessionId,
  view,
  turns,
  total,
  updating,
  activeTurn,
  docked,
  onClose,
  onJump,
  onContinueHere,
  onContinueNew,
  canContinueNew,
}: {
  sessionId: string;
  view: KeyPointsView | null;
  turns: readonly KeyPointTurn[];
  total: number;
  updating: boolean;
  activeTurn: number;
  docked: boolean;
  onClose: () => void;
  onJump: (point: Pick<KeyPoint, 'turnFrom' | 'turnTo'>) => void;
  onContinueHere: (point: KeyPoint, summary: string) => void;
  onContinueNew: ((point: KeyPoint, summary: string) => void) | undefined;
  canContinueNew: boolean;
}) {
  const { t } = useTranslation();
  const toggle = useToggleKeyPoints(sessionId);
  const summary = useKeyPointSummary(sessionId, turns);
  const [filter, setFilter] = useState<KeyPointKind | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState<{ id: string; error: string } | null>(null);
  const [busy, setBusy] = useState<{ id: string; what: 'sum' | 'here' | 'new' } | null>(null);

  const points = view?.points ?? [];
  const counts = new Map<KeyPointKind, number>();
  for (const p of points) counts.set(p.kind, (counts.get(p.kind) ?? 0) + 1);
  const listed = filter ? points.filter((p) => p.kind === filter) : points;

  /** The point's summary: the cached one, else asked for now. */
  const summaryOf = async (p: KeyPoint, what: 'sum' | 'here' | 'new'): Promise<string | null> => {
    if (p.summary && p.summaryTo !== undefined && p.turnTo <= p.summaryTo) return p.summary;
    setFailed(null);
    setBusy({ id: p.id, what });
    try {
      return (await summary.mutateAsync(p)).summary;
    } catch (e) {
      setFailed({ id: p.id, error: describeError(e) });
      return null;
    } finally {
      setBusy(null);
    }
  };

  return (
    <aside
      aria-label={t('chatView.keyPoints.title')}
      className={cn(
        'flex min-h-0 flex-col gap-2 overflow-hidden bg-background',
        docked
          ? 'h-full border-l px-3 py-2'
          : 'max-h-[min(70vh,36rem)] w-[min(22rem,calc(100vw-2rem))] rounded-xl border p-3 shadow-lift',
      )}
    >
      <header className="flex items-center gap-2">
        <Sparkles className="size-3.5 text-muted-foreground" aria-hidden />
        <h2 className="text-sm font-medium">{t('chatView.keyPoints.title')}</h2>
        <AiInfo feature={['chat-keypoints', 'chat-topic-summary']} />
        {updating && <Spinner className="size-3 text-muted-foreground" aria-hidden />}
        <span className="ml-auto flex items-center gap-1.5">
          <Switch
            checked={view?.enabled ?? false}
            disabled={!view || toggle.isPending}
            aria-label={t(
              view?.enabled ? 'chatView.keyPoints.toggleOn' : 'chatView.keyPoints.toggleOff',
            )}
            title={t(
              view?.enabled ? 'chatView.keyPoints.toggleOn' : 'chatView.keyPoints.toggleOff',
            )}
            onCheckedChange={(on) => toggle.mutate(on === view?.global ? null : on)}
          />
          <button
            type="button"
            onClick={onClose}
            aria-label={t('chatView.keyPoints.close')}
            title={t('chatView.keyPoints.close')}
            className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </span>
      </header>

      {view?.enabled && points.length > 1 && counts.size > 1 && (
        <div className="flex flex-wrap gap-1" role="group">
          {[null, ...KEY_POINT_KINDS.filter((k) => counts.has(k))].map((k) => (
            <button
              key={k ?? 'all'}
              type="button"
              aria-pressed={filter === k}
              onClick={() => setFilter(k)}
              className={cn(
                'rounded-full border px-2 py-0.5 text-2xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                filter === k
                  ? 'border-primary/40 bg-primary/10 text-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              {k ? t(`chatView.keyPoints.kind.${k}`) : t('chatView.keyPoints.filterAll')}
              {k && <span className="ml-1 tabular-nums opacity-70">{counts.get(k)}</span>}
            </button>
          ))}
        </div>
      )}

      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 [scrollbar-width:thin]">
        {view && (
          <PlanList
            plans={view.plans}
            activeTurn={activeTurn}
            onJump={(turnFrom, turnTo) => onJump({ turnFrom, turnTo })}
          />
        )}
        {!view ? (
          <p className="py-2 text-xs text-muted-foreground">
            <Spinner className="mr-1.5 inline size-3" aria-hidden />
            {t('chatView.keyPoints.reading')}
          </p>
        ) : !view.enabled ? (
          <div className="grid gap-2 py-2 text-xs text-muted-foreground">
            <p>
              {t(
                view.chat === null && !view.global
                  ? 'chatView.keyPoints.offGlobal'
                  : 'chatView.keyPoints.off',
              )}
            </p>
            <button
              type="button"
              onClick={() => toggle.mutate(view.global ? null : true)}
              className="justify-self-start rounded-md border px-2 py-1 text-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {t('chatView.keyPoints.turnOn')}
            </button>
          </div>
        ) : points.length === 0 ? (
          <p className="py-2 text-xs text-muted-foreground">
            {updating || total >= view.minTurns
              ? t('chatView.keyPoints.reading')
              : t('chatView.keyPoints.empty', { count: view.minTurns })}
          </p>
        ) : (
          <ol className="grid gap-0.5">
            {listed.map((p) => {
              const active = activeTurn >= p.turnFrom && activeTurn <= p.turnTo;
              const open = openId === p.id;
              const cached =
                p.summary && p.summaryTo !== undefined && p.turnTo <= p.summaryTo
                  ? p.summary
                  : null;
              const showing = !!cached && !!shown[p.id];
              const working = busy?.id === p.id ? busy.what : null;
              return (
                <li key={p.id} className="grid">
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-current={active ? 'true' : undefined}
                    onClick={() => {
                      onJump(p);
                      setOpenId(p.id);
                    }}
                    className={cn(
                      'rounded-md px-2 py-1.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      active ? 'bg-accent/70' : 'hover:bg-accent/50',
                      open && 'bg-accent/70',
                    )}
                  >
                    <PointLine point={p} active={active} />
                  </button>
                  {open && (
                    <div className="grid gap-1.5 pt-1 pb-2 pl-7">
                      <div className="flex flex-wrap gap-1">
                        <ActionChip
                          onClick={async () => {
                            if (showing) {
                              setShown((s) => ({ ...s, [p.id]: false }));
                              return;
                            }
                            if (await summaryOf(p, 'sum'))
                              setShown((s) => ({ ...s, [p.id]: true }));
                          }}
                          pending={working === 'sum'}
                        >
                          <Sparkles className="size-3" aria-hidden />
                          {working === 'sum'
                            ? t('chatView.keyPoints.summarizing')
                            : showing
                              ? t('chatView.keyPoints.hideSummary')
                              : t('chatView.keyPoints.summarize')}
                        </ActionChip>
                        <ActionChip
                          title={t('chatView.keyPoints.continueHereHint')}
                          pending={working === 'here'}
                          onClick={async () => {
                            const text = await summaryOf(p, 'here');
                            if (text !== null) onContinueHere(p, text);
                          }}
                        >
                          <MessageSquareQuote className="size-3" aria-hidden />
                          {t('chatView.keyPoints.continueHere')}
                        </ActionChip>
                        {onContinueNew && (
                          <ActionChip
                            title={t('chatView.keyPoints.continueNewHint')}
                            pending={working === 'new'}
                            disabled={!canContinueNew}
                            onClick={async () => {
                              const text = await summaryOf(p, 'new');
                              if (text !== null) onContinueNew(p, text);
                            }}
                          >
                            <ArrowRight className="size-3" aria-hidden />
                            {t('chatView.keyPoints.continueNew')}
                          </ActionChip>
                        )}
                      </div>
                      {failed?.id === p.id && (
                        <p className="text-2xs text-destructive">
                          {t('chatView.keyPoints.summaryFailed', { error: failed.error })}
                        </p>
                      )}
                      {/* AI output: shown as written. */}
                      {showing && cached && (
                        <Markdown
                          source={cached}
                          className="ck-prose rounded-md bg-muted/50 px-2.5 py-2 text-xs"
                        />
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </aside>
  );
}

function ActionChip({
  children,
  onClick,
  pending,
  disabled,
  title,
}: {
  children: React.ReactNode;
  onClick: () => void;
  pending?: boolean;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
    >
      {pending && <Spinner className="size-3" aria-hidden />}
      {children}
    </button>
  );
}

/** The per-chat switch beside the composer of a chat with no message yet: key points on or off from the start. */
export function KeyPointsToggle({ sessionId }: { sessionId: string }) {
  const { t } = useTranslation();
  const view = useKeyPointsView(sessionId).data;
  const toggle = useToggleKeyPoints(sessionId);
  if (!view) return null;
  return (
    <span className="inline-flex items-center gap-1.5 px-1.5 text-xs text-muted-foreground">
      <label className="inline-flex cursor-pointer items-center gap-1.5">
        <Switch
          className="scale-75"
          checked={view.enabled}
          disabled={toggle.isPending}
          title={t(view.enabled ? 'chatView.keyPoints.toggleOn' : 'chatView.keyPoints.toggleOff')}
          onCheckedChange={(on) => toggle.mutate(on === view.global ? null : on)}
        />
        {t('chatView.keyPoints.toggle')}
      </label>
      <AiInfo feature="chat-keypoints" />
    </span>
  );
}
