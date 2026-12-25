import { ListPlus, Rocket, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isSafeBranchName, type Workspace, type AgentKind } from '@relay/shared';
import { AiInfo } from '@/components/AiInfo';
import { agentOptions, useInstalledAgents } from '@/lib/agentPicker';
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
import { useSettings } from '@/lib/settingsApi';
import { useStateSnapshot } from '@/lib/stateApi';
import { GeneratedBy } from '@/components/GeneratedBy';
import {
  useBases,
  useBaseSuggest,
  useCardStart,
  useEnqueueCardStart,
  useInsertBefore,
  useStartProgress,
} from '@/lib/workflowApi';
import {
  briefAttachments,
  CardBrief,
  EMPTY_BRIEF,
  briefFigmaProblem,
  figmaRequest,
  figmaWriteRequest,
  notionRequest,
  type Brief,
} from './CardBrief';
import { useNotionProblems } from '@/components/notion/NotionDocsField';
import { BranchFix } from './BranchFix';
import { DirtyTreePanel } from './DirtyTreePanel';
import { StartProgress } from './StartProgress';
import { GrillToggle } from './GrillToggle';
import {
  branchOverrideFor,
  clearStartDraft,
  draftBriefIsEmpty,
  loadCardDraftFiles,
  readStartDraft,
  toDraftBrief,
  writeStartDraft,
  type StartDraft,
} from './startDraft';
import { revokePreviews } from './attachments';
import { ExistingBranchPrompt } from './ExistingBranchPrompt';
import { RunningSessionPrompt, runningCardSession, sessionHref } from './RunningSessionPrompt';
import { useNavigate } from 'react-router';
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
  const direct = useCardStart();
  const enqueue = useEnqueueCardStart();
  const insert = useInsertBefore();
  const [mode, setMode] = useState<OrderMode>('branch');
  /** "Grill me first": off on a fresh start, kept in the card's draft once turned on. */
  const [grill, setGrill] = useState(false);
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
  const [notionProblem] = useNotionProblems([brief.notion ?? []]);
  const [encoding, setEncoding] = useState(false);
  const [encodeError, setEncodeError] = useState<string | null>(null);
  /** The id of the start in flight, for its live steps. */
  const [progressId, setProgressId] = useState<string | null>(null);
  const steps = useStartProgress(progressId);
  /** Started, but the card could not be moved to In Progress: said here before the dialog closes. */
  const [statusError, setStatusError] = useState<string | null>(null);
  /** A corrected branch name when the card's own is not a valid git branch name; null = the card's is fine. */
  const [branchOverride, setBranchOverride] = useState<string | null>(null);
  const branchOk = branchOverride === null || isSafeBranchName(branchOverride);
  const branch = branchOverride ?? card?.branchName ?? '';
  /** The card's saved draft, read on arrival: the effects below take their fields from it. */
  const restore = useRef<{ cardId: string; draft: StartDraft } | null>(null);
  /** The card whose draft is fully back (files included): saving waits for it, or it would save an empty start. */
  const [restoredFor, setRestoredFor] = useState<string | null>(null);
  const [restoringFiles, setRestoringFiles] = useState(false);
  const [hasDraft, setHasDraft] = useState(false);
  /** A save not yet written (typing debounce): written when the dialog closes. */
  const pendingSave = useRef<(() => void) | null>(null);
  /** The restored base still has to be found in the workspace's branches. */
  const checkBase = useRef(false);
  const draftOf = (id: string | null | undefined) =>
    id && restore.current?.cardId === id ? restore.current.draft : null;

  // Everything belongs to one card: it comes back from the card's draft (files load from IndexedDB).
  useEffect(() => {
    setEncodeError(null);
    setProgressId(null);
    setStatusError(null);
    setRestoredFor(null);
    setRestoringFiles(false);
    const d = open && cardId ? readStartDraft(cardId) : null;
    restore.current = d && cardId ? { cardId, draft: d } : null;
    setHasDraft(!!d);
    setBrief(d ? { ...EMPTY_BRIEF, ...d.brief, files: [] } : EMPTY_BRIEF);
    setAgent(d?.agent ?? null);
    setMode(d?.mode ?? 'branch');
    setGrill(d?.grill === true);
    if (!open || !cardId) return;
    if (!d || d.fileIds.length === 0) {
      setRestoredFor(cardId);
      return;
    }
    let live = true;
    setRestoringFiles(true);
    void loadCardDraftFiles(cardId, d).then((files) => {
      if (!live) return revokePreviews(files);
      setBrief((b) => ({ ...b, files }));
      setRestoringFiles(false);
      setRestoredFor(cardId);
    });
    return () => {
      live = false;
    };
  }, [cardId, open]);
  useEffect(() => {
    const auto = branchOverrideFor(card);
    const saved = draftOf(card?.id)?.branchOverride;
    // The saved fix counts only while the card's own name still needs one.
    setBranchOverride(auto !== null && saved != null ? saved : auto);
  }, [card?.id, card?.branchName, open]);

  /** The workspace a card opens in: a card from the Board opens in the workspace of its repo. */
  const defaultWorkspaceId = useMemo(() => {
    const fit = givenCardId
      ? workspaces.find((w) => w.repoId && card?.domainRepoIds.includes(w.repoId))
      : null;
    return fit?.id ?? ws.id;
  }, [givenCardId, workspaces, card?.domainRepoIds, ws.id]);
  useEffect(() => {
    if (!open) return;
    const saved = draftOf(card?.id)?.workspaceId;
    setWorkspaceId(saved && workspaces.some((w) => w.id === saved) ? saved : defaultWorkspaceId);
    // Only on arrival: a state refresh must not undo a workspace the user picked.
  }, [open, givenCardId, card?.id, workspaces, ws.id]);

  const bases = useBases(open ? workspaceId : null);
  // The answer belongs to one card in one workspace: it must not carry over (unless the draft saved it for this one).
  useEffect(() => {
    const d = draftOf(cardId);
    const own = !!d && d.workspaceId === workspaceId;
    setBase(own ? (d.base ?? '') : '');
    setTargetCardId(own ? (d.targetCardId ?? null) : null);
    checkBase.current = own && !!d.base;
    suggest.reset();
    direct.reset();
    enqueue.reset();
    insert.reset();
  }, [workspaceId, cardId, open]);
  // A saved base that is gone from the workspace is dropped once its branches are known.
  useEffect(() => {
    if (!checkBase.current || !bases.data) return;
    checkBase.current = false;
    if (base && !bases.data.some((b) => b.name === base)) setBase('');
  }, [bases.data, base]);

  // Saved as the user goes (debounced), and forgotten when nothing is left to keep.
  useEffect(() => {
    if (!open || !cardId || restoredFor !== cardId) return;
    const keep =
      !draftBriefIsEmpty(brief, brief.files) ||
      base !== '' ||
      mode !== 'branch' ||
      grill ||
      picked !== null ||
      workspaceId !== defaultWorkspaceId ||
      branchOverride !== branchOverrideFor(card);
    const save = () => {
      pendingSave.current = null;
      if (!keep) {
        if (hasDraft) {
          clearStartDraft(cardId);
          setHasDraft(false);
        }
        return;
      }
      writeStartDraft(
        cardId,
        {
          workspaceId,
          ...(picked !== null ? { agent: picked } : {}),
          base,
          mode,
          grill,
          targetCardId,
          branchOverride,
          brief: toDraftBrief(brief),
        },
        brief.files,
      );
      setHasDraft(true);
    };
    pendingSave.current = save;
    const id = setTimeout(save, 400);
    return () => clearTimeout(id);
  }, [
    open,
    cardId,
    restoredFor,
    workspaceId,
    picked,
    base,
    mode,
    grill,
    targetCardId,
    branchOverride,
    brief,
    hasDraft,
  ]);
  // Closing (or leaving the page) writes what the debounce still held.
  useEffect(() => {
    if (!open) pendingSave.current?.();
  }, [open]);
  useEffect(() => () => pendingSave.current?.(), []);

  /** Back to a fresh start for this card, with its draft forgotten. */
  const discardDraft = () => {
    if (!cardId) return;
    pendingSave.current = null;
    clearStartDraft(cardId);
    restore.current = null;
    checkBase.current = false;
    setHasDraft(false);
    revokePreviews(brief.files);
    setBrief(EMPTY_BRIEF);
    setAgent(null);
    setMode('branch');
    setGrill(false);
    setBase('');
    setTargetCardId(null);
    setBranchOverride(branchOverrideFor(card));
    setWorkspaceId(defaultWorkspaceId);
  };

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
  const busy = encoding || start.isPending;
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
        ...(grill ? { grill: true } : {}),
        ...(brief.extraPrompt.trim() ? { extraPrompt: brief.extraPrompt.trim() } : {}),
        ...figmaRequest(brief),
        ...notionRequest(brief),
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
  /** The card already has an agent at work: the user picks stop-and-start or go-to. */
  const busyCard = runningCardSession(start.error);
  const navigate = useNavigate();
  const treeDirty = start.error instanceof ApiError && start.error.code === 'ws_dirty';

  /** The start for the chosen order. `existing` answers a branch clash; a dirty tree was cleaned before a retry. */
  const launch = (
    extra: Awaited<ReturnType<typeof withBrief>>,
    existing?: 'replace' | 'reuse',
    replaceSession?: string,
  ) => {
    if (!card || !extra) return;
    const id = crypto.randomUUID();
    setProgressId(id);
    setStatusError(null);
    const done = (
      sessionId: string | null,
      ws: string,
      status?: { outcome: string; error: string | null } | null,
    ) => {
      pendingSave.current = null;
      clearStartDraft(card.id);
      setHasDraft(false);
      onStarted(sessionId, ws);
      // The agent runs; a status that did not move is said before closing.
      if (status?.outcome === 'failed') setStatusError(status.error ?? '');
      else onClose();
    };
    if (mode === 'after') {
      if (!target || !agent) return;
      enqueue.mutate(
        {
          cardId: card.id,
          parentCardId: target.cardId,
          workspaceId,
          agent,
          ...(branchOverride ? { branchName: branchOverride } : {}),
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
      // A busy workspace (an agent runs there, or it has changes) gives the card a worktree of its own.
      worktree: 'auto' as const,
      progressId: id,
      ...(branchOverride ? { branchName: branchOverride } : {}),
      ...(existing ? { existing } : {}),
      ...(replaceSession ? { replaceSession } : {}),
      ...extra,
    };
    if (mode === 'before') {
      if (!target?.sessionId) return;
      insert.mutate(
        { ...body, beforeSessionId: target.sessionId },
        { onSuccess: (r) => done(r.sessionId, r.workspaceId, r.status) },
      );
      return;
    }
    direct.mutate(body, { onSuccess: (r) => done(r.sessionId, r.workspaceId, r.status) });
  };

  /** After the tree was stashed or discarded: the status write (if any) already ran, so only the start is retried. */
  const startAfterClean = async () => launch(await withBrief());

  /** The branch already exists and the user chose what to do with it: only the start is retried. */
  const startWithExisting = async (existing: 'replace' | 'reuse') =>
    launch(await withBrief(), existing);

  /** The user chose to stop the card's running agent: the server stops it, then starts this one. */
  const startReplacing = async (sessionId: string) =>
    launch(await withBrief(), undefined, sessionId);

  /** The card moves to In Progress on the server, once its agent has started. */
  const go = async () => {
    if (!card || (needsBase && !base) || !targetOk || !branchOk) return;
    // Files are read first: a bad file must not leave a half-started card.
    const extra = await withBrief();
    if (!extra) return;
    launch(extra);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent variant="sheet" className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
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
        {card && branchOverride !== null && (
          <BranchFix
            title={card.title}
            value={branchOverride}
            disabled={busy}
            onChange={setBranchOverride}
          />
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="grid gap-1 text-xs text-muted-foreground">
            {t('cockpit.startCard.workspace')}
            <Select
              value={workspaceId}
              onChange={(e) => {
                restore.current = null;
                setWorkspaceId(e.target.value);
              }}
            >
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
              {agentOptions(agents)}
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
              <AiInfo feature="base-suggest" />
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
        {agent && <GrillToggle checked={grill} onChange={setGrill} disabled={busy} />}
        {agent && (
          <CardBrief
            cardId={card?.id ?? null}
            workspaceId={workspaceId}
            agent={agent}
            value={brief}
            onChange={setBrief}
            disabled={busy}
          />
        )}
        {restoringFiles && (
          <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner className="size-3.5" aria-hidden />
            {t('cockpit.draft.restoring')}
          </p>
        )}
        {hasDraft && !busy && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="flex-1">{t('cockpit.draft.saved')}</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              onClick={discardDraft}
            >
              {t('cockpit.draft.discard')}
            </Button>
          </div>
        )}
        <Button
          disabled={
            !card?.branchName ||
            !branchOk ||
            (needsBase && !base) ||
            !targetOk ||
            (mode === 'after' && !agent) ||
            busy ||
            (!!agent && (!!briefFigmaProblem(brief) || !!notionProblem))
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
        {(busy || start.isError) && <StartProgress steps={steps} running={busy} />}
        {statusError !== null && (
          <div className="grid gap-2">
            <p role="status" className="text-sm text-muted-foreground">
              {t('cockpit.startProgress.statusFailed', { error: statusError })}
            </p>
            <Button variant="outline" onClick={onClose}>
              {t('cockpit.startProgress.close')}
            </Button>
          </div>
        )}
        {busyCard && (
          <RunningSessionPrompt
            session={busyCard}
            disabled={busy}
            onReplace={() => void startReplacing(busyCard.sessionId)}
            onGoTo={() => {
              onClose();
              void navigate(sessionHref(busyCard));
            }}
            onCancel={() => start.reset()}
          />
        )}
        {start.error && !treeDirty && !branchExists && !busyCard && (
          <p className="text-sm text-destructive">{describeError(start.error)}</p>
        )}
        {encodeError && <p className="text-sm text-destructive">{encodeError}</p>}
        {treeDirty && (
          <DirtyTreePanel
            workspaceId={workspaceId}
            disabled={busy}
            onCleared={() => void startAfterClean()}
          />
        )}
        {branchExists && branch && base && (
          <ExistingBranchPrompt
            branch={branch}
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
