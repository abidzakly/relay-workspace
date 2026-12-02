import { Check, ChevronDown, GitFork, Rocket, Sparkles, X } from 'lucide-react';
import { motion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  AGENT_LABELS,
  isSafeBranchName,
  type AgentKind,
  type StateCard,
  type Workspace,
} from '@relay/shared';
import { useInstalledAgents } from '@/lib/agentPicker';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Select } from '@/components/ui/select';
import { RepoMark } from '@/components/RepoMark';
import { ApiError, describeError } from '@/lib/api';
import { useWorkspaces } from '@/lib/cockpitApi';
import { emit } from '@/lib/reward/engine';
import { useBulkStartMax, useSettings } from '@/lib/settingsApi';
import {
  useBases,
  useCardStart,
  useEnqueueCardStart,
  useStackSuggest,
  useStartProgress,
} from '@/lib/workflowApi';
import {
  BRIEF_FILES_MAX,
  BRIEF_PROMPT_MAX,
  briefAttachments,
  briefIsEmpty,
  BriefFields,
  CardBrief,
  EMPTY_BRIEF,
  figmaLinkProblem,
  figmaWriteRequest,
  mergeBriefs,
  type Brief,
} from './CardBrief';
import { BranchFix } from './BranchFix';
import { StartProgress } from './StartProgress';
import { branchOverrideFor, readDraft, writeDraft } from './startDraft';
import {
  RunningSessionPrompt,
  runningCardSession,
  sessionHref,
  type RunningCardSession,
} from './RunningSessionPrompt';
import { ExistingBranchPrompt, type ExistingBranchChoice } from './ExistingBranchPrompt';
import { Spinner } from '@/components/loading';
import { useReducedMotion } from '@/workspace/useMedia';
import type { StackSuggestLink } from '@relay/shared';
import { StackMap, type MapRow } from './StackMap';
import { StackProposals } from './StackProposals';
import { useOrderTargets, type OrderTarget } from './RunningOrder';
import { planOrder, stackOn, stackProblem } from './stackPlan';

/**
 * Bulk "Start with agent": several cards, each with its own agent. The first card of a workspace starts in it as usual;
 * the next ones (or any card whose workspace is busy or has changes) get a git worktree of their own, so the agents
 * never share a working tree. Each card goes In Progress first, like a single start. One row = one card.
 * A card can also be based on another card of the same start (a stacked branch): it waits in the start queue until that
 * card's branch is pushed, then starts from it, so it builds on that card's work. Or on a card already running (or
 * queued) outside this start: the same queue, its branch is the base.
 */

type Agent = AgentKind;

const PHASE_KEY = {
  planning: 'cockpit.startCard.order.planning',
  working: 'cockpit.startCard.order.working',
  queued: 'cockpit.startCard.order.queued',
} as const;

/** `stop`: stop the card's running agent and start this one. */
type Answer = ExistingBranchChoice | 'stop' | 'skip';

interface Row {
  card: StateCard;
  workspaceId: string;
  agent: Agent;
  /** '' = not loaded yet: the workspace's base branch once its options arrive. */
  base: string;
  /** Stacked: start from this other row's card branch once it is pushed. `base` is then unused. */
  parentCardId: string | null;
  /** What this card's agent gets on top of the card: instructions, Figma links, files. */
  brief: Brief;
  /**
   * The branch to start on in place of the card's own, when that one is not a valid git branch name (a Notion formula
   * ending in ".", say). Prefilled with the closest valid name; the user can edit it. null = the card's name is fine.
   */
  branchOverride: string | null;
}

/** The branch the card starts on. */
const branchOf = (r: Row): string => r.branchOverride ?? r.card.branchName ?? '';
const branchOk = (r: Row): boolean =>
  r.branchOverride === null || isSafeBranchName(r.branchOverride);

type Outcome =
  | { state: 'waiting' }
  /** `progressId`: the start's live steps (`useStartProgress`). */
  | { state: 'running'; progressId?: string | undefined }
  /** The card's branch already exists: the run waits for the user's choice on this row. */
  | { state: 'asking' }
  /** The card already has an agent at work: the run waits for stop-and-start or skip. */
  | { state: 'busyCard'; session: RunningCardSession }
  /** `session`: the card's running agent, when that was why. */
  | { state: 'skipped'; reason?: string; session?: RunningCardSession }
  /** Stacked: waits in the start queue for the parent card's branch. */
  | { state: 'queued'; parentTitle: string }
  | {
      state: 'started';
      workspaceId: string;
      worktree: boolean;
      sessionId: string | null;
      /** The agent runs, but the card was not moved to In Progress: why. */
      statusError: string | null;
    }
  | { state: 'failed'; message: string; progressId?: string | undefined };

/** Parents before the cards stacked on them; otherwise the row order. */
function startOrder(rows: readonly Row[]): Row[] {
  const out: Row[] = [];
  const done = new Set<string>();
  let left = [...rows];
  while (left.length > 0) {
    const next = left.filter(
      (r) =>
        !r.parentCardId ||
        done.has(r.parentCardId) ||
        !rows.some((x) => x.card.id === r.parentCardId),
    );
    if (next.length === 0) {
      out.push(...left);
      break;
    }
    for (const r of next) {
      out.push(r);
      done.add(r.card.id);
    }
    left = left.filter((r) => !done.has(r.card.id));
  }
  return out;
}

/** The installed coding agents as picker entries. */
function useAgentChoices(keep: readonly Agent[]): { value: Agent; label: string }[] {
  return useInstalledAgents(keep).map((value) => ({ value, label: AGENT_LABELS[value] }));
}

export function BulkStartDialog({
  cards,
  onClose,
}: {
  /** null = closed. */
  cards: StateCard[] | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={cards !== null} onOpenChange={(o) => !o && onClose()}>
      {cards && <Body key={cards.map((c) => c.id).join()} cards={cards} onClose={onClose} />}
    </Dialog>
  );
}

function Body({ cards, onClose }: { cards: StateCard[]; onClose: () => void }) {
  const workspaces = (useWorkspaces().data ?? []).filter((w) => w.kind === 'repo');
  const { t } = useTranslation();
  const preferred: Agent = useSettings().data?.agentPreference ?? 'claude';
  const bulkStartMax = useBulkStartMax();
  const agentChoices = useAgentChoices([preferred]);
  const [rows, setRows] = useState<Row[]>([]);
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [running, setRunning] = useState(false);
  const start = useCardStart();
  const enqueue = useEnqueueCardStart();
  /** Resolves the pending "branch already exists" question, per card. */
  const answers = useRef<Record<string, (a: Answer) => void>>({});

  const ask = (cardId: string, outcome: Outcome = { state: 'asking' }) =>
    new Promise<Answer>((resolve) => {
      answers.current[cardId] = resolve;
      setOutcomes((o) => ({ ...o, [cardId]: outcome }));
    });

  const answer = (cardId: string, a: Answer) => {
    const resolve = answers.current[cardId];
    delete answers.current[cardId];
    resolve?.(a);
  };

  // Rows are set once the workspaces are known: each card opens in the workspace of its repo.
  useEffect(() => {
    if (rows.length > 0 || workspaces.length === 0) return;
    setRows(
      cards.slice(0, bulkStartMax).map((card) => ({
        card,
        workspaceId:
          workspaces.find((w) => w.repoId && card.domainRepoIds.includes(w.repoId))?.id ??
          workspaces[0]!.id,
        agent: preferred,
        base: '',
        parentCardId: null,
        brief: { ...EMPTY_BRIEF, extraPrompt: readDraft(card.id) },
        branchOverride: branchOverrideFor(card),
      })),
    );
  }, [cards, workspaces, preferred, rows.length, bulkStartMax]);

  const setRow = (cardId: string, patch: Partial<Row>) =>
    setRows((rs) =>
      rs.map((r) => {
        if (r.card.id === cardId) {
          // Another workspace has other branches: a stack on a card of the old one no longer fits.
          return patch.workspaceId && patch.workspaceId !== r.workspaceId
            ? { ...r, ...patch, parentCardId: null }
            : { ...r, ...patch };
        }
        // Cards stacked on this one must stay in its workspace.
        if (patch.workspaceId && r.parentCardId === cardId && r.workspaceId !== patch.workspaceId)
          return { ...r, parentCardId: null };
        return r;
      }),
    );

  // Typed instructions are saved as they change, and dropped once the card has started.
  useEffect(() => {
    for (const r of rows) {
      const o = outcomes[r.card.id]?.state;
      if (o === 'started' || o === 'queued') writeDraft(r.card.id, '');
      else writeDraft(r.card.id, r.brief.extraPrompt);
    }
  }, [rows, outcomes]);

  const allAgents = (agent: Agent) => setRows((rs) => rs.map((r) => ({ ...r, agent })));

  // ── Start order: stacking by drag, by the row picker, or from the AI's proposals ──
  const reduced = useReducedMotion();
  const suggest = useStackSuggest();
  const [announce, setAnnounce] = useState('');
  /** The last stack that moved a card to another workspace, shown under its row. */
  const [moved, setMoved] = useState<{ cardId: string; name: string } | null>(null);
  const [ai, setAi] = useState<{
    pending: StackSuggestLink[];
    summary: string;
    empty: boolean;
    unread: string[];
  } | null>(null);
  /** The last Apply (all) and the plan before it, for Undo. */
  const [applied, setApplied] = useState<{ links: StackSuggestLink[]; before: Row[] } | null>(null);
  const [hover, setHover] = useState<StackSuggestLink | null>(null);
  // Cards already running or queued outside this start: a row can wait for one of them too.
  const inBatch = useMemo(() => new Set(rows.map((r) => r.card.id)), [rows]);
  const outsideCards = useOrderTargets(inBatch, null);
  const titleOf = (id: string) =>
    rows.find((r) => r.card.id === id)?.card.title ??
    outsideCards.find((x) => x.cardId === id)?.title ??
    '';
  const wsName = (id: string) => workspaces.find((w) => w.id === id)?.name ?? '';

  /** One stack change, from any input. Announced for screen readers. */
  const stack = (childId: string, parentId: string | null, keepUndo = false) => {
    // A running card outside this start: only the link changes, the row keeps its workspace.
    const outside = !!parentId && !rows.some((r) => r.card.id === parentId);
    const out = outside
      ? {
          rows: rows.map((r) => (r.card.id === childId ? { ...r, parentCardId: parentId } : r)),
          movedTo: null,
        }
      : stackOn(rows, childId, parentId);
    setRows(out.rows);
    setMoved(out.movedTo ? { cardId: childId, name: wsName(out.movedTo) } : null);
    if (!keepUndo) setApplied(null);
    setAnnounce(
      parentId
        ? t('cockpit.bulkStart.order.announceAfter', {
            child: titleOf(childId),
            parent: titleOf(parentId),
          })
        : t('cockpit.bulkStart.order.announceRoot', { child: titleOf(childId) }),
    );
  };

  const analyze = () => {
    setApplied(null);
    setAi(null);
    suggest.mutate(
      { cardIds: rows.map((r) => r.card.id) },
      {
        onSuccess: (res) =>
          setAi({
            // Links the plan already has are not news.
            pending: res.links.filter(
              (l) => rows.find((r) => r.card.id === l.cardId)?.parentCardId !== l.afterCardId,
            ),
            summary: res.summary,
            empty: res.links.length === 0,
            unread: res.unread,
          }),
      },
    );
  };

  const dropProposal = (l: StackSuggestLink) =>
    setAi((a) => a && { ...a, pending: a.pending.filter((x) => x !== l) });

  const applyOne = (l: StackSuggestLink) => {
    stack(l.cardId, l.afterCardId);
    dropProposal(l);
    setHover(null);
  };

  const applyAll = () => {
    if (!ai) return;
    let cur = rows;
    const done: StackSuggestLink[] = [];
    for (const l of ai.pending) {
      if (stackProblem(cur, l.cardId, l.afterCardId)) continue;
      cur = stackOn(cur, l.cardId, l.afterCardId).rows;
      done.push(l);
    }
    setApplied({ links: done, before: rows });
    setRows(cur);
    setMoved(null);
    setAi({ ...ai, pending: ai.pending.filter((l) => !done.includes(l)) });
    setHover(null);
    setAnnounce(t('cockpit.bulkStart.ai.applied', { count: done.length }));
  };

  const undo = () => {
    if (!applied) return;
    setRows(applied.before);
    setAi((a) => a && { ...a, pending: [...applied.links, ...a.pending] });
    setApplied(null);
  };

  const mapRows: MapRow[] = rows.map((r) => ({
    ...r,
    color: workspaces.find((w) => w.id === r.workspaceId)?.color ?? 'sky',
    agentLabel: AGENT_LABELS[r.agent],
  }));
  const proposed = new Map((ai?.pending ?? []).map((l) => [l.cardId, l.afterCardId] as const));
  const lit = new Set(hover ? [hover.cardId, hover.afterCardId] : []);

  // ── Order briefs: one per stack, keyed by its first card; every card of the stack gets it on top of its own ──
  const [orderBriefs, setOrderBriefs] = useState<Record<string, Brief>>({});
  const [openOrder, setOpenOrder] = useState<string | null>(null);
  /** The first card of the order `r` belongs to; null when `r` is a card on its own. */
  const orderRootOf = (r: Row): string | null => {
    let cur: Row = r;
    const seen = new Set<string>();
    while (cur.parentCardId && !seen.has(cur.card.id)) {
      seen.add(cur.card.id);
      const up = rows.find((x) => x.card.id === cur.parentCardId);
      if (!up) break;
      cur = up;
    }
    const isOrder = cur !== r || rows.some((x) => x.parentCardId === r.card.id);
    return isOrder ? cur.card.id : null;
  };
  const orderBriefOf = (r: Row): Brief | null => {
    const root = orderRootOf(r);
    return root ? (orderBriefs[root] ?? null) : null;
  };
  const briefFor = (r: Row) => mergeBriefs(orderBriefOf(r), r.brief);
  /** Opens an order's brief and brings it into view (from the map's chip). */
  const showOrderBrief = (rootId: string) => {
    setOpenOrder(rootId);
    requestAnimationFrame(() =>
      document
        .getElementById(`order-brief-${rootId}`)
        ?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' }),
    );
  };

  const finished = Object.values(outcomes).some(
    (o) =>
      o.state === 'started' ||
      o.state === 'failed' ||
      o.state === 'skipped' ||
      o.state === 'queued',
  );
  const rowReady = (r: Row) => {
    const merged = briefFor(r);
    return (
      r.base !== '' &&
      branchOk(r) &&
      !figmaLinkProblem(merged.figmaUrl) &&
      !merged.filesOver &&
      !merged.promptOver
    );
  };
  const ready = rows.length > 0 && rows.every(rowReady);

  /** Starts every row, or only `only` (a retry of failed rows). */
  const go = async (only?: readonly string[]) => {
    setRunning(true);
    const picked = only ? rows.filter((r) => only.includes(r.card.id)) : rows;
    setOutcomes((prev) => ({
      ...(only ? prev : {}),
      ...Object.fromEntries(picked.map((r) => [r.card.id, { state: 'waiting' } as Outcome])),
    }));
    // How each card ended, for the cards stacked on it (state updates land too late to read here).
    const ended: Record<string, Outcome['state']> = only
      ? Object.fromEntries(Object.entries(outcomes).map(([id, o]) => [id, o.state]))
      : {};
    const mark = (cardId: string, o: Outcome) => {
      ended[cardId] = o.state;
      setOutcomes((prev) => ({ ...prev, [cardId]: o }));
    };
    // One at a time, parents first: each start sees the sessions the previous ones opened, so it knows to take a
    // worktree.
    for (const r of startOrder(rows).filter((x) => picked.includes(x))) {
      const parent = r.parentCardId ? rows.find((x) => x.card.id === r.parentCardId) : undefined;
      // Stacked on a card running outside this start: queued like an in-batch parent.
      const outside =
        !parent && r.parentCardId
          ? outsideCards.find((x) => x.cardId === r.parentCardId)
          : undefined;
      if (parent) {
        const p = ended[parent.card.id];
        if (p !== 'started' && p !== 'queued') {
          mark(r.card.id, {
            state: 'skipped',
            reason: `Not queued: "${parent.card.title}" did not start.`,
          });
          continue;
        }
      }
      setOutcomes((o) => ({ ...o, [r.card.id]: { state: 'running' } }));
      // The card's brief on top of its order's brief, when it is part of an order.
      const brief = briefFor(r);
      try {
        // Files are read before the status write: a bad file must not leave the card In Progress with no agent.
        let attachments: Awaited<ReturnType<typeof briefAttachments>>;
        try {
          attachments = await briefAttachments(brief.files);
        } catch (e) {
          throw new Error(`Could not read a file: ${(e as Error).message}`, { cause: e });
        }
        const extraPrompt = brief.extraPrompt.trim();
        const figmaUrl = brief.figmaUrl.trim();
        if (!branchOk(r)) throw new Error(t('cockpit.bulkStart.row.branchStillBad'));
        const branchName = r.branchOverride ?? undefined;
        // The card moves to In Progress on the server once its agent has started (a queued card: when the queue starts
        // it).
        const progressId = crypto.randomUUID();
        setOutcomes((o) => ({ ...o, [r.card.id]: { state: 'running', progressId } }));
        if (parent || outside) {
          await enqueue.mutateAsync({
            cardId: r.card.id,
            parentCardId: parent?.card.id ?? outside!.cardId,
            workspaceId: r.workspaceId,
            agent: r.agent,
            ...(branchName ? { branchName } : {}),
            ...(extraPrompt ? { extraPrompt } : {}),
            ...(figmaUrl ? { figmaUrl } : {}),
            ...(attachments.length > 0 ? { attachments } : {}),
            ...figmaWriteRequest(brief, r.agent),
          });
          mark(r.card.id, {
            state: 'queued',
            parentTitle: parent?.card.title ?? outside!.title,
          });
          continue;
        }
        const startRow = (existing?: ExistingBranchChoice, replaceSession?: string) =>
          start.mutateAsync({
            cardId: r.card.id,
            workspaceId: r.workspaceId,
            base: r.base,
            agent: r.agent,
            worktree: 'auto',
            progressId,
            ...(branchName ? { branchName } : {}),
            ...(existing ? { existing } : {}),
            ...(replaceSession ? { replaceSession } : {}),
            ...(extraPrompt ? { extraPrompt } : {}),
            ...(figmaUrl ? { figmaUrl } : {}),
            ...(attachments.length > 0 ? { attachments } : {}),
            ...figmaWriteRequest(brief, r.agent),
          });
        // Nothing was started when the server asks back: the start is retried with the user's choice.
        let res: Awaited<ReturnType<typeof startRow>> | null = null;
        let existing: ExistingBranchChoice | undefined;
        let replaceSession: string | undefined;
        let skipped: Outcome | null = null;
        while (!res && !skipped) {
          try {
            res = await startRow(existing, replaceSession);
          } catch (e) {
            const busyCard = runningCardSession(e);
            if (busyCard && !replaceSession) {
              const a = await ask(r.card.id, { state: 'busyCard', session: busyCard });
              if (a === 'skip') skipped = { state: 'skipped', session: busyCard };
              else replaceSession = busyCard.sessionId;
            } else if (e instanceof ApiError && e.code === 'branch_exists' && !existing) {
              const a = await ask(r.card.id);
              if (a === 'skip' || a === 'stop') skipped = { state: 'skipped' };
              else existing = a;
            } else {
              throw e;
            }
            if (!skipped) {
              setOutcomes((o) => ({ ...o, [r.card.id]: { state: 'running', progressId } }));
            }
          }
        }
        if (!res) {
          mark(r.card.id, skipped!);
          continue;
        }
        mark(r.card.id, {
          state: 'started',
          workspaceId: res.workspaceId,
          worktree: res.worktree,
          sessionId: res.sessionId,
          statusError: res.status?.outcome === 'failed' ? (res.status.error ?? '') : null,
        });
      } catch (e) {
        setOutcomes((prev) => {
          const cur = prev[r.card.id];
          const progressId = cur && 'progressId' in cur ? cur.progressId : undefined;
          return {
            ...prev,
            [r.card.id]: { state: 'failed', message: describeError(e), progressId },
          };
        });
        ended[r.card.id] = 'failed';
      }
    }
    setRunning(false);
    emit({ level: 'tick', key: 'cockpit:bulk-start', repeatable: true });
  };

  return (
    <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
      <DialogHeader>
        <DialogTitle>
          Start {rows.length || cards.length} with <span className="type-accent">agents</span>
        </DialogTitle>
        <DialogDescription>
          {t('cockpit.bulkStart.description')}
          {cards.length > bulkStartMax && t('cockpit.bulkStart.onlyFirst', { count: bulkStartMax })}
        </DialogDescription>
      </DialogHeader>

      {workspaces.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No workspaces yet. Add one in{' '}
          <Link to="/settings#workspaces" className="underline underline-offset-4">
            Settings → Workspaces
          </Link>{' '}
          first.
        </p>
      ) : (
        <>
          {!finished && !running && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="type-micro text-muted-foreground">All agents</span>
              {agentChoices.map((a) => (
                <Button
                  key={a.value}
                  size="sm"
                  variant="outline"
                  onClick={() => allAgents(a.value)}
                >
                  {a.label}
                </Button>
              ))}
            </div>
          )}
          {rows.length > 1 && (
            <section
              aria-labelledby="bulk-start-order"
              className="grid gap-3 rounded-surface border border-hairline p-3"
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h3 id="bulk-start-order" className="text-sm font-medium">
                  {t('cockpit.bulkStart.order.title')}
                </h3>
                <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                  {t('cockpit.bulkStart.order.hint')}
                </p>
                {!finished && !running && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={suggest.isPending}
                    onClick={analyze}
                  >
                    {suggest.isPending ? <Spinner /> : <Sparkles />}
                    {suggest.isPending
                      ? t('cockpit.bulkStart.ai.analyzing')
                      : t('cockpit.bulkStart.ai.analyze')}
                  </Button>
                )}
              </div>
              <StackMap
                rows={mapRows}
                locked={running || finished}
                analyzing={suggest.isPending}
                proposed={proposed}
                highlight={lit}
                onStack={(child, parent) => stack(child, parent)}
                orderFilled={
                  new Set(
                    Object.entries(orderBriefs)
                      .filter(([, b]) => !briefIsEmpty(b))
                      .map(([id]) => id),
                  )
                }
                onOrderBrief={showOrderBrief}
              />
              <StackProposals
                pending={ai?.pending ?? []}
                summary={ai?.summary ?? null}
                empty={ai?.empty ?? false}
                unread={ai?.unread ?? []}
                applied={applied ? applied.links.length : null}
                error={suggest.error ? describeError(suggest.error) : null}
                titleOf={titleOf}
                onApply={applyOne}
                onDismiss={dropProposal}
                onApplyAll={applyAll}
                onDismissAll={() => setAi((a) => a && { ...a, pending: [] })}
                onUndo={undo}
                onHover={setHover}
              />
              <p aria-live="polite" className="sr-only">
                {announce}
              </p>
            </section>
          )}
          <ul className="divide-y divide-border border-y">
            {planOrder(rows).flatMap(({ row: r, depth }) => [
              // An order (a stack) opens with its shared brief, right above its first card.
              ...(depth === 0 && rows.some((x) => x.parentCardId === r.card.id)
                ? [
                    <OrderBriefRow
                      key={`order-${r.card.id}`}
                      root={r}
                      chain={planOrder(rows)
                        .filter((o) => orderRootOf(o.row) === r.card.id)
                        .map((o) => o.row.card.title)}
                      value={orderBriefs[r.card.id] ?? EMPTY_BRIEF}
                      open={openOrder === r.card.id}
                      locked={running || finished}
                      onOpenChange={(o) =>
                        setOpenOrder((cur) => (o ? r.card.id : cur === r.card.id ? null : cur))
                      }
                      onChange={(b) => setOrderBriefs((m) => ({ ...m, [r.card.id]: b }))}
                    />,
                  ]
                : []),
              <motion.li
                key={r.card.id}
                layout={!reduced}
                transition={{ type: 'tween', ease: [0.16, 1, 0.3, 1], duration: 0.36 }}
                style={{ paddingLeft: `${depth * 1.5}rem` }}
              >
                <BulkRow
                  row={r}
                  rows={rows}
                  outside={outsideCards}
                  depth={depth}
                  workspaces={workspaces}
                  outcome={outcomes[r.card.id]}
                  locked={running || (finished && outcomes[r.card.id]?.state !== 'failed')}
                  onRetry={
                    outcomes[r.card.id]?.state === 'failed' && !running && rowReady(r)
                      ? () => void go([r.card.id])
                      : undefined
                  }
                  movedTo={moved?.cardId === r.card.id ? moved.name : null}
                  onChange={(patch) => setRow(r.card.id, patch)}
                  onStack={(parentId) => stack(r.card.id, parentId)}
                  onAnswer={(a) => answer(r.card.id, a)}
                  withOrderBrief={(() => {
                    const ob = orderBriefOf(r);
                    return !!ob && !briefIsEmpty(ob);
                  })()}
                  mergeProblem={(() => {
                    const m = briefFor(r);
                    if (m.filesOver)
                      return t('cockpit.bulkStart.orderBrief.filesOver', { max: BRIEF_FILES_MAX });
                    if (m.promptOver)
                      return t('cockpit.bulkStart.orderBrief.promptOver', {
                        max: BRIEF_PROMPT_MAX,
                      });
                    return null;
                  })()}
                />
              </motion.li>,
            ])}
          </ul>
        </>
      )}

      <DialogFooter>
        {finished && !running ? (
          <Button onClick={onClose}>Close</Button>
        ) : (
          <>
            <Button variant="outline" disabled={running} onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={!ready || running} onClick={() => void go()}>
              {running ? <Spinner /> : <Rocket />}
              {running ? 'Starting…' : `Start ${rows.length}`}
            </Button>
          </>
        )}
      </DialogFooter>
    </DialogContent>
  );
}

function BulkRow({
  row,
  rows,
  outside,
  depth,
  workspaces,
  outcome,
  locked,
  movedTo,
  onChange,
  onStack,
  onAnswer,
  onRetry,
  withOrderBrief,
  mergeProblem,
}: {
  row: Row;
  /** All rows: the cards this one can be stacked on. */
  rows: readonly Row[];
  /** Cards running or queued outside this start, which this one can wait for too. */
  outside: readonly OrderTarget[];
  /** How deep in a stack the row sits (0 = starts from the base branch). */
  depth: number;
  workspaces: Workspace[];
  outcome: Outcome | undefined;
  locked: boolean;
  /** The last stack moved this card to that workspace. */
  movedTo: string | null;
  onChange: (patch: Partial<Row>) => void;
  /** Start after that card (null = straight from the base branch). */
  onStack: (parentId: string | null) => void;
  onAnswer: (a: Answer) => void;
  /** A failed row: start it again with what the row holds now. Unset while it cannot be started. */
  onRetry?: (() => void) | undefined;
  /** The card's order has a brief too: the agent gets both. */
  withOrderBrief: boolean;
  /** The card's brief and its order's brief together are more than one start takes. */
  mergeProblem: string | null;
}) {
  const { t } = useTranslation();
  const rowAgents = useAgentChoices([row.agent]);
  const steps = useStartProgress(
    outcome && 'progressId' in outcome ? (outcome.progressId ?? null) : null,
  );
  const bases = useBases(row.workspaceId);
  const ws = workspaces.find((w) => w.id === row.workspaceId);
  const figmaProblem = figmaLinkProblem(row.brief.figmaUrl);
  // Any other card with a branch that does not already wait on this one. Another workspace's card moves this one there.
  const stackable = rows.filter(
    (r) =>
      r.card.id !== row.card.id &&
      !!r.card.branchName?.trim() &&
      !stackProblem(rows, row.card.id, r.card.id),
  );
  // Running cards of this row's repo (a worktree counts as its repo).
  const outsideTargets = outside.filter((x) => !ws?.repoId || x.repoId === ws.repoId);
  const parent = row.parentCardId
    ? (rows.find((r) => r.card.id === row.parentCardId)?.card ??
      outside.find((x) => x.cardId === row.parentCardId))
    : undefined;
  // The workspace's own base branch is the default, as in the single start.
  useEffect(() => {
    if (row.base === '' && bases.data?.[0]) onChange({ base: bases.data[0].name });
  }, [bases.data, row.base, onChange]);

  return (
    <div className="grid gap-2 py-3">
      <div className="flex items-start gap-2">
        {depth > 0 && (
          <GitFork className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        )}
        {ws && <RepoMark color={ws.color} className="mt-0.5" />}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium break-words">{row.card.title}</p>
          <p
            className={
              row.branchOverride !== null
                ? 'truncate font-mono text-xs text-muted-foreground line-through'
                : 'truncate font-mono text-xs text-muted-foreground'
            }
          >
            {row.card.branchName}
          </p>
        </div>
        <OutcomeMark outcome={outcome} />
      </div>
      {row.branchOverride !== null &&
        (outcome === undefined || outcome.state === 'waiting' || outcome.state === 'failed') && (
          <BranchFix
            title={row.card.title}
            value={row.branchOverride}
            disabled={locked}
            onChange={(branchOverride) => onChange({ branchOverride })}
          />
        )}
      {outcome?.state === 'asking' ? (
        <ExistingBranchPrompt
          branch={branchOf(row)}
          base={row.base}
          disabled={false}
          onChoose={onAnswer}
          onCancel={() => onAnswer('skip')}
          cancelLabel="Skip card"
        />
      ) : outcome?.state === 'busyCard' ? (
        <RunningSessionPrompt
          session={outcome.session}
          disabled={false}
          onReplace={() => onAnswer('stop')}
          onGoTo={() => onAnswer('skip')}
          onCancel={() => onAnswer('skip')}
          cancelLabel="Skip card"
        />
      ) : outcome?.state === 'skipped' && outcome.session ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {t('cockpit.runningSession.skipped')}
          <Link to={sessionHref(outcome.session)} className="underline underline-offset-4">
            {t('cockpit.runningSession.open')}
          </Link>
        </p>
      ) : outcome?.state === 'skipped' ? (
        <p className="text-sm text-muted-foreground">
          {outcome.reason ?? 'Skipped: the branch was left as it is.'}
        </p>
      ) : outcome?.state === 'queued' ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          Waits for &quot;{outcome.parentTitle}&quot; to push its branch, then starts from it.
          <Link to="/cockpit" className="underline underline-offset-4">
            See the queue →
          </Link>
        </p>
      ) : outcome?.state === 'started' ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {outcome.worktree ? (
            <>
              <GitFork className="size-4" aria-hidden /> In its own worktree.
            </>
          ) : (
            'In the workspace.'
          )}
          <Link
            to={`/cockpit?ws=${encodeURIComponent(outcome.workspaceId)}${outcome.sessionId ? `&session=${encodeURIComponent(outcome.sessionId)}` : ''}`}
            className="underline underline-offset-4"
          >
            Open →
          </Link>
          {outcome.statusError !== null && (
            <span className="basis-full text-xs">
              {t('cockpit.startProgress.statusFailed', { error: outcome.statusError })}
            </span>
          )}
        </p>
      ) : (
        <div className="grid gap-2">
          {(outcome?.state === 'running' || outcome?.state === 'failed') && (
            <StartProgress steps={steps} running={outcome.state === 'running'} />
          )}
          {outcome?.state === 'failed' && (
            <div className="flex flex-wrap items-center gap-2">
              <p role="alert" className="min-w-0 flex-1 text-sm text-destructive">
                {outcome.message}
              </p>
              <Button size="sm" variant="outline" disabled={!onRetry} onClick={onRetry}>
                <Rocket />
                {t('cockpit.bulkStart.row.retry')}
              </Button>
            </div>
          )}
          <div className="grid gap-2 sm:grid-cols-3">
            <Select
              aria-label={`Workspace for ${row.card.title}`}
              value={row.workspaceId}
              disabled={locked}
              onChange={(e) => onChange({ workspaceId: e.target.value, base: '' })}
            >
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </Select>
            <Select
              aria-label={`Agent for ${row.card.title}`}
              value={row.agent}
              disabled={locked}
              onChange={(e) => onChange({ agent: e.target.value as Agent })}
            >
              {rowAgents.map((a) => (
                <option key={a.value} value={a.value}>
                  {a.label}
                </option>
              ))}
            </Select>
            <Select
              aria-label={t('cockpit.bulkStart.row.baseLabel', { title: row.card.title })}
              value={row.parentCardId ? '' : row.base}
              disabled={locked || !bases.data || !!row.parentCardId}
              onChange={(e) => onChange({ base: e.target.value })}
            >
              {row.parentCardId ? (
                <option value="">{t('cockpit.bulkStart.row.fromParent')}</option>
              ) : (
                !bases.data && <option value="">Loading…</option>
              )}
              {(bases.data ?? []).map((b) => (
                <option key={b.name} value={b.name}>
                  {b.label}
                </option>
              ))}
            </Select>
          </div>
          <Select
            aria-label={t('cockpit.bulkStart.row.startsAfterLabel', { title: row.card.title })}
            value={row.parentCardId ?? ''}
            disabled={
              locked || (stackable.length === 0 && outsideTargets.length === 0 && !row.parentCardId)
            }
            onChange={(e) => onStack(e.target.value || null)}
          >
            <option value="">{t('cockpit.bulkStart.row.now')}</option>
            {outsideTargets.length > 0 ? (
              <>
                <optgroup label={t('cockpit.bulkStart.row.inBatch')}>
                  {stackable.map((r) => (
                    <option key={r.card.id} value={r.card.id}>
                      {t('cockpit.bulkStart.row.startsAfter', { title: r.card.title })}
                    </option>
                  ))}
                </optgroup>
                <optgroup label={t('cockpit.bulkStart.row.running')}>
                  {outsideTargets.map((x) => (
                    <option key={x.cardId} value={x.cardId}>
                      {t('cockpit.bulkStart.row.runningOption', {
                        title: t('cockpit.bulkStart.row.startsAfter', { title: x.title }),
                        phase: t(PHASE_KEY[x.phase]),
                      })}
                    </option>
                  ))}
                </optgroup>
              </>
            ) : (
              stackable.map((r) => (
                <option key={r.card.id} value={r.card.id}>
                  {t('cockpit.bulkStart.row.startsAfter', { title: r.card.title })}
                </option>
              ))
            )}
          </Select>
          {parent && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <GitFork className="size-3.5 shrink-0" aria-hidden />
              {t('cockpit.bulkStart.row.stacked', { title: parent.title })}
            </p>
          )}
          {movedTo && (
            <p className="text-xs text-river-ink">
              {t('cockpit.bulkStart.order.movedTo', { name: movedTo })}
            </p>
          )}
          <details className="group rounded-surface border border-hairline" open={!!figmaProblem}>
            <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm">
              <ChevronDown
                className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
                aria-hidden
              />
              <span className="font-medium">Brief for the agent</span>
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                {briefSummary(row.brief)}
                {withOrderBrief && ` ${t('cockpit.bulkStart.orderBrief.plus')}`}
              </span>
              {figmaProblem && (
                <span className="text-xs text-destructive">{t('cockpit.brief.figmaCheck')}</span>
              )}
              {mergeProblem && (
                <span className="text-xs text-destructive" title={mergeProblem}>
                  {mergeProblem}
                </span>
              )}
            </summary>
            <div className="border-t border-hairline p-3">
              <CardBrief
                cardId={row.card.id}
                value={row.brief}
                onChange={(brief) => onChange({ brief })}
                disabled={locked}
                agent={row.agent}
              />
            </div>
          </details>
        </div>
      )}
    </div>
  );
}

/** The brief every card of one order (stack) gets, on top of each card's own. */
function OrderBriefRow({
  root,
  chain,
  value,
  open,
  locked,
  onOpenChange,
  onChange,
}: {
  root: Row;
  /** The order's card titles, first to last. */
  chain: string[];
  value: Brief;
  open: boolean;
  locked: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (b: Brief) => void;
}) {
  const { t } = useTranslation();
  const label = chain.join(' → ');
  const problem = figmaLinkProblem(value.figmaUrl);
  return (
    <li id={`order-brief-${root.card.id}`} className="scroll-mt-4 py-3">
      <details
        className="group rounded-surface border border-foreground/20 bg-muted/30"
        open={open || !!problem}
        onToggle={(e) => onOpenChange(e.currentTarget.open)}
      >
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm">
          <ChevronDown
            className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
            aria-hidden
          />
          <GitFork className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="shrink-0 font-medium">{t('cockpit.bulkStart.orderBrief.title')}</span>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={label}>
            {label}
          </span>
          {!briefIsEmpty(value) && (
            <span className="shrink-0 text-xs text-muted-foreground">{briefSummary(value)}</span>
          )}
          {problem && (
            <span className="text-xs text-destructive">{t('cockpit.brief.figmaCheck')}</span>
          )}
        </summary>
        <div className="grid gap-2 border-t border-hairline p-3">
          <p className="text-xs text-muted-foreground">{t('cockpit.bulkStart.orderBrief.hint')}</p>
          <BriefFields
            agent={root.agent}
            value={value}
            onChange={onChange}
            disabled={locked}
            instructionsPlaceholder={t('cockpit.bulkStart.orderBrief.placeholder')}
          />
        </div>
      </details>
    </li>
  );
}

/** One line on what the agent gets on top of the card. */
function briefSummary(b: Brief): string {
  const parts = [
    b.extraPrompt.trim() && 'instructions',
    b.figmaUrl.trim() && 'Figma',
    b.files.length > 0 && `${b.files.length} file${b.files.length === 1 ? '' : 's'}`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : 'What the agent reads, your instructions, files';
}

function OutcomeMark({ outcome }: { outcome: Outcome | undefined }) {
  if (!outcome) return null;
  switch (outcome.state) {
    case 'waiting':
      return <span className="text-xs text-muted-foreground">waiting</span>;
    case 'running':
      return (
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Spinner className="size-3.5" aria-hidden /> starting
        </span>
      );
    case 'asking':
      return <span className="text-xs text-destructive">needs your answer</span>;
    case 'skipped':
      return <span className="text-xs text-muted-foreground">skipped</span>;
    case 'queued':
      return <span className="text-xs text-muted-foreground">queued</span>;
    case 'started':
      return (
        <span className="flex items-center gap-1 text-xs text-success">
          <Check className="size-3.5" aria-hidden /> started
        </span>
      );
    case 'failed':
      return (
        <span className="flex items-center gap-1 text-xs text-destructive">
          <X className="size-3.5" aria-hidden /> failed
        </span>
      );
  }
}
