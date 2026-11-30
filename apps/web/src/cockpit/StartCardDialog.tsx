import { ListPlus, Rocket, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type Workspace, type AgentKind } from '@relay/shared';
import { AgentOptions, useInstalledAgents } from '@/lib/agentPicker';
import { PickRow, PickTag } from '@/components/PickRow';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { ApiError, describeError } from '@/lib/api';
import { useApplyWrite, usePreviewWrite } from '@/lib/cardApi';
import { useSettings } from '@/lib/settingsApi';
import { useStateSnapshot } from '@/lib/stateApi';
import { GeneratedBy } from '@/components/GeneratedBy';
import {
  useBases,
  useBaseSuggest,
  useCardStart,
  useEnqueueCardStart,
  useInsertBefore,
} from '@/lib/workflowApi';
import {
  briefAttachments,
  CardBrief,
  EMPTY_BRIEF,
  figmaLinkProblem,
  figmaWriteRequest,
  type Brief,
} from './CardBrief';
import { DirtyTreePanel } from './DirtyTreePanel';
import { ExistingBranchPrompt } from './ExistingBranchPrompt';
import { Spinner } from '@/components/loading';
import { OrderModePicker, OrderTargetList, useOrderTargets, type OrderMode } from './RunningOrder';

/**
 * Card start from the app: pick a card (or arrive with one from the Board) → ALWAYS choose
 * the base branch (the base, a branch with an open MR, or ask AI) → status In Progress (the usual preview + token write)
 * → `git checkout -b <Branch formula> <base>` → an agent session that follows the repo's `ruleset/` and stops at the push.
 * The order can also follow the work already running: after a card session (queued until its branch is pushed), or
 * before one that still plans (that session waits and is rebased onto this card's branch).
 */
export function StartCardDialog({
  ws,
  workspaces,
  cardId: givenCardId,
  open,
  onClose,
  onStarted,
}: {
  ws: Workspace;
  workspaces: Workspace[];
  /** Chosen on the Board: the card list is skipped. */
  cardId: string | null;
  open: boolean;
  onClose: () => void;
  onStarted: (sessionId: string | null, workspaceId: string) => void;
}) {
  const { t } = useTranslation();
  const state = useStateSnapshot();
  const preview = usePreviewWrite();
  const apply = useApplyWrite();
  const direct = useCardStart();
  const enqueue = useEnqueueCardStart();
  const insert = useInsertBefore();
  const [mode, setMode] = useState<OrderMode>('branch');
  const [targetCardId, setTargetCardId] = useState<string | null>(null);
  // Whichever start this order uses: its error and pending state drive the panels below.
  const start = mode === 'after' ? enqueue : mode === 'before' ? insert : direct;
  const suggest = useBaseSuggest();
  const [filter, setFilter] = useState('');
  const [pickedCardId, setPickedCardId] = useState<string | null>(null);
  const [workspaceId, setWorkspaceId] = useState(ws.id);
  const [base, setBase] = useState('');
  const preferred = useSettings().data?.agentPreference ?? 'claude';
  const [picked, setAgent] = useState<AgentKind | '' | null>(null);
  const agent = picked ?? preferred;
  const agents = useInstalledAgents([preferred, agent || null]);
  const allCards = state.data?.cards;
  const cardId = givenCardId ?? pickedCardId;
  const card = allCards?.find((c) => c.id === cardId) ?? null;
  const resuming = /in progress/i.test(card?.status ?? '');
  const [brief, setBrief] = useState<Brief>(EMPTY_BRIEF);
  const [encoding, setEncoding] = useState(false);
  const [encodeError, setEncodeError] = useState<string | null>(null);
  // Instructions and files belong to one card.
  useEffect(() => {
    setBrief(EMPTY_BRIEF);
    setEncodeError(null);
  }, [cardId, open]);

  // A card from the Board opens in the workspace of its repo.
  useEffect(() => {
    if (!open) return;
    const fit = givenCardId
      ? workspaces.find((w) => w.repoId && card?.domainRepoIds.includes(w.repoId))
      : null;
    setWorkspaceId(fit?.id ?? ws.id);
    // Only on arrival: a state refresh must not undo a workspace the user picked.
  }, [open, givenCardId, card?.id, workspaces, ws.id]);

  const bases = useBases(open ? workspaceId : null);
  // The answer belongs to one card in one workspace: it must not carry over.
  useEffect(() => {
    setBase('');
    setTargetCardId(null);
    suggest.reset();
    direct.reset();
    enqueue.reset();
    insert.reset();
  }, [workspaceId, cardId, open]);

  const workspace = workspaces.find((w) => w.id === workspaceId) ?? ws;
  const cards = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return (allCards ?? [])
      .filter(
        (c) =>
          c.mine &&
          c.branchName &&
          (!workspace.repoId ||
            c.domainRepoIds.length === 0 ||
            c.domainRepoIds.includes(workspace.repoId)),
      )
      .filter((c) => !/complete|done|ready to test|archived/i.test(c.status ?? ''))
      .filter(
        (c) =>
          !f || c.title.toLowerCase().includes(f) || (c.branchName ?? '').toLowerCase().includes(f),
      )
      .slice(0, 40);
  }, [allCards, filter, workspace.repoId]);
  const busy = encoding || preview.isPending || apply.isPending || start.isPending;
  const targets = useOrderTargets(cardId, workspace.repoId ?? null);
  const target = targets.find((x) => x.cardId === targetCardId) ?? null;
  const targetOk =
    mode === 'branch' ||
    (!!target && (mode === 'after' || (target.phase === 'planning' && !!target.sessionId)));
  // A queued card starts from its parent's branch; the other two need a base.
  const needsBase = mode !== 'after';

  /** The brief as the API takes it; files are read only now, right before the start. */
  const withBrief = async () => {
    if (!agent) return {};
    setEncoding(true);
    setEncodeError(null);
    try {
      const attachments = await briefAttachments(brief.files);
      return {
        ...(brief.extraPrompt.trim() ? { extraPrompt: brief.extraPrompt.trim() } : {}),
        ...(brief.figmaUrl.trim() ? { figmaUrl: brief.figmaUrl.trim() } : {}),
        ...(attachments.length > 0 ? { attachments } : {}),
        ...figmaWriteRequest(brief, agent),
      };
    } catch (e) {
      setEncodeError(t('cockpit.startCard.fileError', { message: (e as Error).message }));
      return null;
    } finally {
      setEncoding(false);
    }
  };

  const branchExists = start.error instanceof ApiError && start.error.code === 'branch_exists';
  const treeDirty = start.error instanceof ApiError && start.error.code === 'ws_dirty';

  /** The start for the chosen order. `existing` answers a branch clash; a dirty tree was cleaned before a retry. */
  const launch = (extra: Awaited<ReturnType<typeof withBrief>>, existing?: 'replace' | 'reuse') => {
    if (!card || !extra) return;
    const done = (sessionId: string | null, ws: string) => {
      onStarted(sessionId, ws);
      onClose();
    };
    if (mode === 'after') {
      if (!target || !agent) return;
      enqueue.mutate(
        {
          cardId: card.id,
          parentCardId: target.cardId,
          workspaceId,
          agent,
          ...extra,
        },
        { onSuccess: () => done(null, workspaceId) },
      );
      return;
    }
    if (!base) return;
    const body = {
      cardId: card.id,
      workspaceId,
      base,
      agent: agent || null,
      ...(existing ? { existing } : {}),
      ...extra,
    };
    if (mode === 'before') {
      if (!target?.sessionId) return;
      insert.mutate(
        { ...body, beforeSessionId: target.sessionId },
        { onSuccess: (r) => done(r.sessionId, r.workspaceId) },
      );
      return;
    }
    direct.mutate(body, { onSuccess: (r) => done(r.sessionId, workspaceId) });
  };

  /** After the tree was stashed or discarded: the status write (if any) already ran, so only the start is retried. */
  const startAfterClean = async () => launch(await withBrief());

  /** The branch already exists and the user chose what to do with it: only the start is retried. */
  const startWithExisting = async (existing: 'replace' | 'reuse') =>
    launch(await withBrief(), existing);

  const go = async () => {
    if (!card || (needsBase && !base) || !targetOk) return;
    // Files are read before the status write: a bad file must not leave the card In Progress with no agent.
    const extra = await withBrief();
    if (!extra) return;
    const begin = () => launch(extra);
    if (/in progress/i.test(card.status ?? '')) return begin();
    preview.mutate(
      { kind: 'status', cardId: card.id, to: 'In Progress' },
      {
        onSuccess: (p) =>
          apply.mutate(
            {
              request: { kind: 'status', cardId: card.id, to: 'In Progress' },
              confirmToken: p.confirmToken,
            },
            { onSuccess: begin },
          ),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="top-auto bottom-0 w-full sm:w-[calc(100%-1.5rem)] max-h-[90dvh] max-w-none translate-y-0 overflow-y-auto rounded-t-sheet rounded-b-none sm:bottom-auto sm:top-1/2 sm:max-w-lg sm:-translate-y-1/2 sm:rounded-sheet">
        <DialogHeader>
          <DialogTitle>
            {resuming ? t('cockpit.startCard.titleResume') : t('cockpit.startCard.title')}
          </DialogTitle>
          <DialogDescription>
            {resuming
              ? t('cockpit.startCard.descriptionResume')
              : t('cockpit.startCard.description')}
          </DialogDescription>
        </DialogHeader>
        {givenCardId ? (
          <div className="rounded-xl border px-3 py-2">
            {card ? (
              <>
                <span className="block text-sm font-medium [overflow-wrap:anywhere]">
                  {card.title}
                </span>
                <span className="block font-mono text-2xs text-muted-foreground [overflow-wrap:anywhere]">
                  {card.branchName ?? t('cockpit.startCard.noBranch')} · {card.status ?? '—'}
                </span>
              </>
            ) : (
              <span className="text-sm text-muted-foreground">
                {state.isPending
                  ? t('cockpit.startCard.loadingCard')
                  : t('cockpit.startCard.notCached')}
              </span>
            )}
          </div>
        ) : (
          <>
            <Input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={t('cockpit.startCard.search')}
            />
            <ul className="grid max-h-56 gap-1.5 overflow-y-auto p-0.5">
              {cards.map((c) => (
                <li key={c.id}>
                  <PickRow
                    size="sm"
                    selected={c.id === pickedCardId}
                    onSelect={() => setPickedCardId(c.id)}
                    title={c.title}
                    meta={<span className="font-mono">{c.branchName}</span>}
                    trailing={<PickTag>{c.status ?? '—'}</PickTag>}
                    pickedLabel=""
                  />
                </li>
              ))}
              {state.data && cards.length === 0 && (
                <p className="text-sm text-muted-foreground">{t('cockpit.startCard.noCards')}</p>
              )}
            </ul>
          </>
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="grid gap-1 text-xs text-muted-foreground">
            {t('cockpit.startCard.workspace')}
            <Select value={workspaceId} onChange={(e) => setWorkspaceId(e.target.value)}>
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </Select>
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            {t('cockpit.startCard.agent')}
            <Select value={agent} onChange={(e) => setAgent(e.target.value as typeof agent)}>
              <AgentOptions agents={agents} />
              <option value="">{t('cockpit.startCard.noAgent')}</option>
            </Select>
          </label>
        </div>
        <fieldset className="grid gap-1.5">
          <legend className="mb-1.5 text-sm font-medium">
            {t('cockpit.startCard.order.legend')}
          </legend>
          <OrderModePicker
            value={mode}
            onChange={(m) => {
              setMode(m);
              setTargetCardId(null);
            }}
            disabled={busy}
          />
          {mode !== 'branch' && (
            <>
              <p className="text-xs text-muted-foreground">
                {t(`cockpit.startCard.order.${mode}Hint`)}
              </p>
              <OrderTargetList
                mode={mode}
                targets={targets}
                value={targetCardId}
                onChange={setTargetCardId}
              />
              {mode === 'after' && !agent && (
                <p className="text-xs text-destructive">
                  {t('cockpit.startCard.order.needsAgent')}
                </p>
              )}
            </>
          )}
        </fieldset>
        {needsBase && (
          <fieldset className="grid gap-1.5">
            <div className="flex items-center gap-2">
              <legend className="text-sm font-medium">{t('cockpit.startCard.baseLegend')}</legend>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="ml-auto h-7 text-xs"
                disabled={!card || suggest.isPending}
                onClick={() =>
                  card &&
                  suggest.mutate(
                    { cardId: card.id, workspaceId },
                    { onSuccess: (r) => setBase(r.base) },
                  )
                }
              >
                {suggest.isPending ? (
                  <Spinner className="size-3.5" aria-hidden />
                ) : (
                  <Sparkles className="size-3.5" aria-hidden />
                )}
                {t('cockpit.startCard.analyze')}
              </Button>
            </div>
            <div className="grid max-h-52 gap-1.5 overflow-y-auto p-0.5">
              {(bases.data ?? []).map((b) => (
                <PickRow
                  key={b.name}
                  size="sm"
                  selected={base === b.name}
                  onSelect={() => setBase(b.name)}
                  title={<span className="font-mono text-xs">{b.label}</span>}
                  trailing={
                    suggest.data?.base === b.name ? (
                      <PickTag em>{t('cockpit.startCard.aiPick')}</PickTag>
                    ) : null
                  }
                  pickedLabel=""
                />
              ))}
              {bases.isPending && <Spinner className="size-4" />}
            </div>
            {suggest.data && <p className="text-xs text-muted-foreground">{suggest.data.reason}</p>}
            {suggest.data?.generatedBy && <GeneratedBy by={suggest.data.generatedBy} />}
            {(bases.error || suggest.error) && (
              <p className="text-xs text-destructive">
                {describeError(bases.error ?? suggest.error)}
              </p>
            )}
          </fieldset>
        )}
        {agent && (
          <CardBrief
            cardId={card?.id ?? null}
            value={brief}
            onChange={setBrief}
            disabled={busy}
            agent={agent}
          />
        )}
        <Button
          disabled={
            !card?.branchName ||
            (needsBase && !base) ||
            !targetOk ||
            (mode === 'after' && !agent) ||
            busy ||
            (!!agent && !!figmaLinkProblem(brief.figmaUrl))
          }
          onClick={() => void go()}
        >
          {busy ? (
            <Spinner className="size-4" />
          ) : mode === 'after' ? (
            <ListPlus className="size-4" />
          ) : (
            <Rocket className="size-4" />
          )}
          {mode === 'after' ? t('cockpit.startCard.queue') : t('cockpit.startCard.start')}
        </Button>
        {(preview.error || apply.error || (start.error && !treeDirty && !branchExists)) && (
          <p className="text-sm text-destructive">
            {describeError(preview.error ?? apply.error ?? start.error)}
          </p>
        )}
        {encodeError && <p className="text-sm text-destructive">{encodeError}</p>}
        {treeDirty && (
          <DirtyTreePanel
            workspaceId={workspaceId}
            disabled={busy}
            onCleared={() => void startAfterClean()}
          />
        )}
        {branchExists && card?.branchName && base && (
          <ExistingBranchPrompt
            branch={card.branchName}
            base={base}
            disabled={busy}
            onChoose={(existing) => void startWithExisting(existing)}
            onCancel={() => start.reset()}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
