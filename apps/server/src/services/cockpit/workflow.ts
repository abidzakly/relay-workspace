import { cardForBranch, setCardLink } from '../cardLinks';
import { stackedChildrenOf } from '../mrStack';
import { createHash } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import {
  DeckStateSchema,
  type AgentKind,
  type BaseSuggestResult,
  type StackSuggestLink,
  type Workspace,
  type StackSuggestResult,
  type MrOrderResult,
  type CardContentPreview,
  AGENT_LABELS,
  type CardStartAttachment,
  type CardStartStage,
  type CardStartStatus,
  type CommitMessageResult,
  type DeckSource,
  isSafeBranchName,
  type ChatFileRef,
  type MrChatMessage,
  type MrMentionFiles,
  type ReviewDiscussion,
  parseFigmaUrl,
  type RunBranchResult,
  AGENT_KINDS,
  ENGINE_CAPS,
  isConversationKind,
  extractFigmaMentions,
  figmaLinksFromText,
  type FigmaLink,
  type NotionDocLink,
  extractBranchMentions,
  extractMrRefs,
  type ThreadChatState,
  type ThreadExplainResponse,
  withGrill,
} from '@relay/shared';
import type { ConfigStore } from '../../config/store';
import type { EventBus } from '../../sync/eventBus';
import type { AppDb } from '../../db';
import { cardBodies, links, mrs, reviewDecks } from '../../db/schema';
import { idKey } from '../familyTree';
import type { FigmaService } from '../figma/figmaService';
import { autoLabel, saveFigmaNode } from '../figma/figmaRefs';
import type { Logger } from '../../util/logger';
import { ActionError } from '../actionError';
import { attachmentGroup, decodeAttachment } from './attachmentFiles';
import type { AttachmentKind } from './attachmentStore';
import type { AiService } from '../ai/aiService';
import { AiError } from '../ai/provider';
import { extractLinks, openLinks } from './linkContext';
import { mentionContext, mentionFiles, type MentionDeps } from './mentions';
import { ThreadChatStore, type ThreadKey } from './threadChatStore';
import { withFiles, type ChatFileStore } from '../chatFiles';
import { refContext } from './threadRefs';
import { mrThreadsMarkdown, parseMrUrl } from './mrThreadsBrief';
import { GitlabService } from '../gitlabService';
import type { HttpClient } from '../httpClient';
import { mapGitlabError } from '../mrActions';
import { renderChatHistory } from '../mrCreate';
import { listCards } from '../notionStore';
import type { ReadyForMrService } from '../readyForMr';
import { threadCode } from '../threadCode';
import type { CardContentService, CardContent } from './cardContent';
import { suggestMrOrder } from './mrOrder';
import { type CheckoutBranchResult, type CockpitHost, CockpitHostError, type WsRef } from './host';
import type { CommitResult } from './branchOps';
import type { ExistingBranch } from './workflowOps';
import type { CockpitSessionService, SessionView } from './sessionService';
import { readNotionDocs, saveNotionDocs } from './notionBrief';
import type { NotionDocsService } from '../notionDocs';
import {
  cardStartPrompt,
  explainThreadVars,
  extractUploads,
  mrRevisePrompt,
  stackRestackPrompt,
  threadPrompt,
  type SkippedTool,
  type ThreadAgentMode,
} from './threadPrompt';
import { threadsBatchPrompt } from './threadsPrompt';
import type { WorkspaceService } from './workspaces';

/**
 * the "needs your attention" inbox, and card start (branch from the right base + an agent
 * session primed with the card and the workflow rules).
 */

export interface AttentionItem {
  kind: 'agent_waiting' | 'turn_review' | 'ready_for_mr' | 'saved_note';
  title: string;
  detail: string;
  /** Dashboard path. */
  to: string;
  at: number;
}

/** Open branches the AI base suggestion looks into (each costs one GitLab compare). */
const SUGGEST_CANDIDATES_MAX = 12;
const SUGGEST_FILES_MAX = 60;

const AGENT_KIND_SET = new Set<string>(AGENT_KINDS);

type BriefSource = 'card' | 'mine' | 'figma' | 'notion';

/** What the user put in the Make more changes / Propose changes dialog. */
interface ReviseBrief {
  agent?: AgentKind | undefined;
  model?: string | undefined;
  extraPrompt?: string | undefined;
  /** Legacy newline-separated form of `figmaLinks`. */
  figmaUrl?: string | undefined;
  /** Figma node links, labelled for `@figma:<label>`. */
  figmaLinks?: readonly FigmaLink[] | undefined;
  attachments?: readonly CardStartAttachment[] | undefined;
  /** "Agent may edit Figma". */
  figmaWrite?: boolean | undefined;
}

interface ReviseResult {
  workspaceId: string;
  sessionId: string;
  branch: string;
  attachments: number;
  failedAttachments: number;
}

/** Characters of each card's Notion content that "Analyze order with AI" reads. */
const STACK_CONTENT_CHARS = 3000;

const CONFIDENCE_RANK = { high: 3, medium: 2, low: 1 } as const;

/**
 * Keeps the AI's links that can be applied: both ids in the batch (mapped back to the batch's own spelling), no
 * self-link, one parent per card (the most confident), and no loop (the weakest link of each loop goes).
 */
export function cleanStackLinks(
  ids: readonly string[],
  links: readonly StackSuggestLink[],
): StackSuggestLink[] {
  const canon = new Map(ids.map((id) => [idKey(id), id] as const));
  const best = new Map<string, StackSuggestLink>();
  for (const l of links) {
    const cardId = canon.get(idKey(l.cardId));
    const afterCardId = canon.get(idKey(l.afterCardId));
    if (!cardId || !afterCardId || cardId === afterCardId) continue;
    const prev = best.get(cardId);
    if (!prev || CONFIDENCE_RANK[l.confidence] > CONFIDENCE_RANK[prev.confidence]) {
      best.set(cardId, { ...l, cardId, afterCardId });
    }
  }
  const kept = new Map(best);
  for (;;) {
    let loop: StackSuggestLink[] | null = null;
    for (const start of kept.keys()) {
      const path: StackSuggestLink[] = [];
      const seen = new Set<string>();
      let cur: string | undefined = start;
      while (cur !== undefined && kept.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        const l: StackSuggestLink = kept.get(cur)!;
        path.push(l);
        cur = l.afterCardId;
      }
      if (cur !== undefined && seen.has(cur)) {
        loop = path.slice(path.findIndex((l) => l.cardId === cur));
        break;
      }
    }
    if (!loop) break;
    const weakest = loop.reduce((a, b) =>
      CONFIDENCE_RANK[b.confidence] < CONFIDENCE_RANK[a.confidence] ? b : a,
    );
    kept.delete(weakest.cardId);
  }
  return [...kept.values()];
}

export class CockpitWorkflowService {
  constructor(
    private readonly d: {
      store: AppDb;
      host: CockpitHost;
      workspaces: WorkspaceService;
      sessions: CockpitSessionService;
      ready: ReadyForMrService;
      config: ConfigStore;
      http: HttpClient;
      log: Logger;
      ai: AiService;
      cardContent?: CardContentService;
      /** Reads the card's Figma nodes so the agent gets exact design values, not only pictures. */
      figma?: FigmaService;
      /** Reads the Notion docs picked for a card with the Settings connection. */
      notionDocs?: NotionDocsService;
      /** Agent sessions get the Notion connection in their env, so the prompt may point to `nts`. */
      notionNts?: () => boolean;
      /** Called after files were saved for an agent, so cleanup knows what each attachment folder belongs to. */
      onAttachments?: (a: {
        group: string;
        workspaceId: string;
        kind: AttachmentKind;
        refId: string;
      }) => void;
      /** Carries card start progress (`card.start.progress`) to the dialog that asked for it. */
      bus?: EventBus;
      /** Moves the card to In Progress once its agent session started (or its branch is ready, with no agent). */
      markInProgress?: (cardId: string) => Promise<CardStartStatus>;
      /** Files sent with "Ask AI" questions (kept in Relay's data folder). */
      chatFiles?: ChatFileStore;
    },
  ) {}

  private threadChatStore: ThreadChatStore | null = null;
  private get threadChats(): ThreadChatStore {
    this.threadChatStore ??= new ThreadChatStore({ state: this.d.config, db: this.d.store });
    return this.threadChatStore;
  }

  private gitlab(repoId: string): GitlabService {
    try {
      return GitlabService.forRepo(this.d.config, repoId, {
        http: this.d.http,
        store: this.d.store,
        log: this.d.log,
      });
    } catch {
      throw new ActionError(
        409,
        'gitlab_not_configured',
        'GitLab is not configured for this repo.',
      );
    }
  }

  /**
   * Figma nodes of a card: the links of the dialog (and any pasted in its instructions), the Test Bench link (hand-set or
   * found in the body), the frames mapped to its ACs, then any other Figma node link in the card body. Deduped, at most
   * `FIGMA_NODES_MAX`. Links without a node are skipped: a whole file is too big to hand over. Each gets the label the
   * person gave it, or one made without AI (its Figma name through the bridge, else `figma-<n>`).
   *
   * Every node is read through the Figma MCP bridge only, so this throws before anything changes on disk when the
   * bridge is down, a file is not open with the plugin, or the instructions mention a label nobody gave.
   */
  private async figmaTargets(
    cardId: string,
    content: CardContent | null,
    dialog: readonly FigmaLink[],
    instructions: string | null,
  ): Promise<FigmaTarget[]> {
    const named = extractFigmaMentions(instructions ?? '');
    if (!this.d.figma) {
      if (named.length) throw unknownFigmaLabels(named, []);
      return [];
    }
    const out: Omit<FigmaTarget, 'label' | 'auto'>[] = [];
    const given = new Map<string, { label: string; auto: boolean }>();
    const add = (url: string, where: string | null, link?: FigmaLink) => {
      const p = parseFigmaUrl(url);
      if (!p?.nodeId || out.length >= FIGMA_NODES_MAX) return;
      const k = `${p.fileKey}:${p.nodeId}`;
      if (out.some((t) => `${t.fileKey}:${t.nodeId}` === k)) return;
      out.push({ fileKey: p.fileKey, nodeId: p.nodeId, url, where });
      if (link) given.set(k, { label: link.label, auto: link.auto });
    };
    for (const l of dialog) add(l.url, 'from the dialog', l);
    for (const l of instructions ? extractLinks(instructions, 50) : []) {
      add(l, 'pasted in my instructions');
    }
    const row = this.d.store.db
      .select()
      .from(cardBodies)
      .where(eq(cardBodies.cardId, cardId))
      .get();
    const benchUrl =
      row?.figmaOverride ?? (row?.body as { figmaUrl?: string | null } | undefined)?.figmaUrl;
    const bench = benchUrl ? parseFigmaUrl(benchUrl) : null;
    if (benchUrl && bench) {
      add(benchUrl, 'the card link');
      for (const [ac, nodeId] of Object.entries(row?.frames ?? {})) {
        add(figmaNodeUrl(bench.fileKey, nodeId), ac);
      }
    }
    const links = content
      ? [...content.card.links, ...extractLinks(content.card.markdown, 50)]
      : [];
    for (const l of links) add(l, 'linked in the card');
    if (out.length === 0) {
      if (named.length) throw unknownFigmaLabels(named, []);
      return [];
    }
    await this.d.figma.requireOpen([...new Set(out.map((t) => t.fileKey))]);
    const taken = [...given.values()].map((g) => g.label);
    const targets: FigmaTarget[] = [];
    for (const t of out) {
      const g = given.get(`${t.fileKey}:${t.nodeId}`);
      if (g) {
        targets.push({ ...t, ...g });
        continue;
      }
      const label = await autoLabel(this.d.figma, t, taken);
      taken.push(label);
      targets.push({ ...t, label, auto: true });
    }
    const unknown = named.filter((l) => !targets.some((t) => t.label === l));
    if (unknown.length) {
      throw unknownFigmaLabels(
        unknown,
        targets.map((t) => t.label),
      );
    }
    return targets;
  }

  /** A running agent would have its files swapped underneath it. */
  private async refuseWhileAgentRuns(workspaceId: string, stopped?: string): Promise<void> {
    const live = (await this.d.sessions.list()).some(
      (s) =>
        s.id !== stopped &&
        s.workspaceId === workspaceId &&
        AGENT_KIND_SET.has(s.kind) &&
        s.state !== 'exited',
    );
    if (live) {
      throw new ActionError(
        409,
        'agent_running',
        'An agent session is still running in this workspace. Stop it first: switching branch would change its files.',
      );
    }
  }

  /**
   * The Relay worktree (of the repo workspace `parentId`) that has `branch` checked out, when no agent runs in it. A
   * card started before keeps its worktree after its session ended; starting it again goes back there, since git
   * refuses the branch anywhere else.
   */
  private async worktreeOnBranch(
    parentId: string,
    branch: string,
    /** A session just stopped for this start, which the list may still show as running. */
    stopped?: string,
  ): Promise<Workspace | null> {
    const sessions = await this.d.sessions.list();
    for (const wt of this.d.workspaces.worktreesOf(parentId)) {
      try {
        const status = await this.d.host.wsStatus(this.d.workspaces.ref(wt.id));
        if (status.branch !== branch) continue;
      } catch {
        continue; // folder gone or unreadable
      }
      const live = sessions.some(
        (s) =>
          s.id !== stopped &&
          s.workspaceId === wt.id &&
          AGENT_KIND_SET.has(s.kind) &&
          s.state !== 'exited',
      );
      if (live) {
        throw new ActionError(
          409,
          'agent_running',
          `An agent session is still running in ${wt.name}, which has this branch. Stop it first.`,
        );
      }
      return wt;
    }
    return null;
  }

  /** A workspace another card cannot start in right now: an agent runs there, or its tree has changes. */
  private async busy(workspaceId: string, stopped?: string): Promise<boolean> {
    const live = (await this.d.sessions.list()).some(
      (s) =>
        s.id !== stopped &&
        s.workspaceId === workspaceId &&
        AGENT_KIND_SET.has(s.kind) &&
        s.state !== 'exited',
    );
    if (live) return true;
    const status = await this.d.host.wsStatus(this.d.workspaces.ref(workspaceId));
    return status.dirty.length > 0;
  }

  /**
   * Stashes or discards a workspace's uncommitted changes so a card can start there (Start dialog, on `ws_dirty`).
   * Refused while an agent runs in it: its files would vanish from under it.
   */
  async cleanTree(
    workspaceId: string,
    mode: 'stash' | 'discard',
  ): Promise<{ mode: 'stash' | 'discard'; stash: string | null }> {
    await this.refuseWhileAgentRuns(workspaceId);
    const r = await this.d.host.wsCleanTree(this.d.workspaces.ref(workspaceId), mode);
    this.d.log.info({ workspaceId, mode, stash: r.stash }, 'workspace tree cleared');
    return r;
  }

  /** `origin/<base>` of the workspace's repository: what "the branch's own commits" are counted from. */
  private originBase(workspaceId: string): string {
    const repoId = this.d.workspaces.get(workspaceId).repoId;
    const base = (repoId ? this.d.config.getRepo(repoId)?.baseBranch : null) ?? 'main';
    return `origin/${base}`;
  }

  /**
   * Keeps a workspace's uncommitted changes as a commit (Create MR, on a dirty tree): a new commit with `message`, or
   * amended into the branch's last commit. Refused while an agent runs in it, like `cleanTree`.
   */
  async commitTree(
    workspaceId: string,
    opts: { message?: string | undefined; amend: boolean },
  ): Promise<CommitResult> {
    await this.refuseWhileAgentRuns(workspaceId);
    const r = await this.d.host.wsCommit(this.d.workspaces.ref(workspaceId), {
      ...opts,
      base: this.originBase(workspaceId),
    });
    this.d.log.info({ workspaceId, sha: r.sha, amended: r.amended }, 'workspace tree committed');
    return r;
  }

  /** "Smart commit": an AI-written message for the workspace's uncommitted changes, in the style of its recent commits. */
  async commitMessage(workspaceId: string): Promise<CommitMessageResult> {
    const ref = this.d.workspaces.ref(workspaceId);
    const [d, log] = await Promise.all([
      this.d.host.wsDiff(ref, 'working'),
      this.d.host.wsLog(ref, this.originBase(workspaceId)).catch(() => []),
    ]);
    if (d.files.length === 0) {
      throw new ActionError(409, 'clean', 'There is nothing to commit.');
    }
    const diff = d.files
      .map((f) => `### ${f.path}\n${f.diff ?? (f.binary ? '(binary)' : '(too large)')}`)
      .join('\n\n')
      .slice(0, 150_000);
    const recent =
      log
        .slice(0, 10)
        .map((c) => `- ${c.subject}`)
        .join('\n') || '(none)';
    const { output, generatedBy } = await this.d.ai.run('commit-message', { diff, recent });
    return { message: output.message.trim(), generatedBy };
  }

  /** Test bench "Check out": puts the workspace on `branch`. Refuses a dirty tree (`ws_dirty`) or a running agent. */
  async checkoutBranch(
    workspaceId: string,
    branch: string,
  ): Promise<{ branch: string; synced: boolean }> {
    const { synced } = await this.ensureBranch(workspaceId, branch);
    this.d.log.info({ workspaceId, branch, synced }, 'workspace branch checked out');
    return { branch, synced };
  }

  /**
   * The workspace to use for `branch`: a worktree of the repo workspace that has it checked out already (git keeps a
   * branch in one worktree only, so the repo workspace cannot switch to it), else the repo workspace itself.
   */
  private async holderOf(repoWorkspaceId: string, branch: string): Promise<string> {
    for (const wt of this.d.workspaces.worktreesOf(repoWorkspaceId)) {
      const status = await this.d.host.wsStatus(this.d.workspaces.ref(wt.id)).catch(() => null);
      if (status?.branch === branch) return wt.id;
    }
    return repoWorkspaceId;
  }

  /** Puts a workspace on a branch, refusing when that would pull it from under a running agent. */
  private async ensureBranch(workspaceId: string, branch: string): Promise<CheckoutBranchResult> {
    const ref = this.d.workspaces.ref(workspaceId);
    const status = await this.d.host.wsStatus(ref);
    if (status.branch !== branch) await this.refuseWhileAgentRuns(workspaceId);
    return this.d.host.wsCheckoutBranch(ref, branch);
  }

  /**
   * "Run this branch" (Create MR, MR Inbox, Code Review, Test Bench run): the repo's workspace on the Mac, on `branch`,
   * fetched and tracked when it is not local yet. A worktree that already holds the branch is used as is.
   */
  async prepareRunBranch(repoId: string, branch: string): Promise<RunBranchResult> {
    const repoWorkspaceId = this.d.workspaces.forRepo(repoId);
    if (!repoWorkspaceId) {
      throw new ActionError(
        404,
        'no_workspace',
        'No local workspace holds this repository yet. Add it under Settings → Workspaces first.',
        { repoId },
      );
    }
    const workspaceId = await this.holderOf(repoWorkspaceId, branch);
    let r: CheckoutBranchResult;
    try {
      r = await this.ensureBranch(workspaceId, branch);
    } catch (e) {
      // The dialog needs the workspace (e.g. to clear a dirty tree in place), so every refusal names it.
      const extra = (d: unknown) => ({ ...(typeof d === 'object' && d ? d : {}), workspaceId });
      if (e instanceof CockpitHostError)
        throw new CockpitHostError(e.code, e.message, e.status, extra(e.details));
      if (e instanceof ActionError)
        throw new ActionError(e.status, e.code, e.message, extra(e.details));
      throw e;
    }
    const fetchFailed = r.fetchFailed ?? null;
    this.d.log.info(
      { workspaceId, branch, synced: r.synced, fetchFailed: fetchFailed?.reason ?? null },
      'run branch prepared',
    );
    return { workspaceId, branch, synced: r.synced, fetchFailed };
  }

  /** The workspace an agent works on for a deck, on the deck's branch. Null = no workspace holds the repo. */
  async prepareDeckBranch(source: DeckSource): Promise<{ workspaceId: string } | null> {
    if (source.kind === 'local') return { workspaceId: source.workspaceId };
    const repoWorkspaceId = this.d.workspaces.forRepo(source.repoId);
    if (!repoWorkspaceId) return null;
    let branch = source.kind === 'compare' ? source.to : null;
    if (source.kind === 'mr') {
      const mr = this.d.store.db
        .select({ sourceBranch: mrs.sourceBranch })
        .from(mrs)
        .where(and(eq(mrs.repoId, source.repoId), eq(mrs.iid, source.iid)))
        .get();
      if (!mr) throw new ActionError(404, 'mr_not_found', 'This MR is not in the cache.');
      branch = mr.sourceBranch;
    }
    if (!branch) return { workspaceId: repoWorkspaceId };
    const workspaceId = await this.holderOf(repoWorkspaceId, branch);
    await this.ensureBranch(workspaceId, branch);
    return { workspaceId };
  }

  async attention(): Promise<{ items: AttentionItem[] }> {
    const items: AttentionItem[] = [];
    let sessions: SessionView[] = [];
    try {
      sessions = await this.d.sessions.list();
    } catch {
      /* host unreachable: the other sources still count */
    }
    for (const s of sessions) {
      if (!s.waiting) continue;
      const files = s.turn?.files ?? 0;
      if (files > 0 && s.turn?.reviewed) continue;
      if (files > 0) {
        items.push({
          kind: 'turn_review',
          title: s.turn?.headline ?? `${s.title}: ${files} file${files === 1 ? '' : 's'} changed`,
          detail: `Agent turn ready to review · ${s.workspaceId}`,
          to: `/review/local/${encodeURIComponent(s.workspaceId)}/deck?mode=turn${s.turn?.checkpoint ? `&base=${s.turn.checkpoint}` : ''}`,
          at: s.lastOutputAt ?? s.startedAt,
        });
      } else {
        items.push({
          kind: 'agent_waiting',
          title: `${s.title} is waiting for input`,
          detail: s.chat ? 'Chat' : s.workspaceId,
          to: `/cockpit?session=${s.id}`,
          at: s.lastOutputAt ?? s.startedAt,
        });
      }
    }
    for (const r of this.d.ready.list()) {
      items.push({
        kind: 'ready_for_mr',
        title: r.branch,
        detail: `Ready for an MR · ${r.repoName}`,
        to: `/mr-create/${encodeURIComponent(r.repoId)}?branch=${encodeURIComponent(r.branch)}`,
        at: r.pushedAt,
      });
    }
    for (const row of this.d.store.db.select().from(reviewDecks).all()) {
      const st = DeckStateSchema.safeParse(row.state);
      if (!st.success) continue;
      for (const n of st.data.notes) {
        if (n.status !== 'saved' && n.status !== 'stale') continue;
        items.push({
          kind: 'saved_note',
          title: n.text.slice(0, 120),
          detail: `${row.title} · ${n.file}${n.lines[0] ? `:${n.lines[0]}` : ''}${n.status === 'stale' ? ' (stale)' : ''}`,
          to: deckRoute(row.source as DeckSource),
          at: n.createdAt,
        });
      }
    }
    items.sort((a, b) => b.at - a.at);
    return { items };
  }

  /** Base choices for a card start: the workspace base, then branches with an open MR, then pushed ones without an MR. */
  bases(workspaceId: string): { name: string; label: string }[] {
    const w = this.d.workspaces.get(workspaceId);
    const out = [{ name: w.defaultBase, label: `${w.defaultBase} (base branch)` }];
    if (!w.repoId) return out;
    const open = this.d.store.db
      .select({ repoId: mrs.repoId, branch: mrs.sourceBranch, iid: mrs.iid })
      .from(mrs)
      .where(inArray(mrs.state, ['opened', 'locked']))
      .all()
      .filter((m) => m.repoId === w.repoId && m.branch !== w.defaultBase)
      .sort((a, b) => a.branch.localeCompare(b.branch));
    for (const m of open) {
      out.push({ name: `origin/${m.branch}`, label: `${m.branch} (open MR !${m.iid})` });
    }
    const withMr = new Set(open.map((m) => m.branch));
    const pushed = this.d.ready
      .branchHeads(w.repoId)
      .map((h) => h.branch)
      .filter((b) => !withMr.has(b) && b !== w.defaultBase)
      .sort();
    for (const b of new Set(pushed)) {
      out.push({ name: `origin/${b}`, label: `${b} (pushed, no MR yet)` });
    }
    return out;
  }

  /**
   * "Let AI decide": which offered base suits this card, from the card's title and what each open branch changes. The
   * choice stays the user's: this only pre-selects one. A branch that cannot be read is still offered, without its files.
   */
  async suggestBase(input: { cardId: string; workspaceId: string }): Promise<BaseSuggestResult> {
    const cards = listCards(this.d.store);
    const card = cards.find((c) => c.id === input.cardId);
    if (!card) throw new ActionError(404, 'card_not_found', 'Card not found.');
    const w = this.d.workspaces.get(input.workspaceId);
    const bases = this.bases(input.workspaceId);
    if (bases.length === 1) {
      return {
        base: bases[0]!.name,
        reason: 'No open MR or pushed branch to stack on, so the base branch is the only choice.',
        generatedBy: null,
      };
    }
    const svc = this.gitlab(w.repoId!);
    const candidates = await Promise.all(
      bases.slice(0, SUGGEST_CANDIDATES_MAX + 1).map(async (b) => {
        if (b.name === w.defaultBase) return { name: b.name, label: b.label, isDefaultBase: true };
        const branch = b.name.replace(/^origin\//, '');
        const owner = cards.find((c) => c.branchName?.trim() === branch);
        const diff = await svc.compare(w.defaultBase, branch).catch(() => null);
        return {
          name: b.name,
          label: b.label,
          card: owner?.title ?? null,
          commits: diff?.commits.map((c) => c.title) ?? null,
          files: diff?.files.slice(0, SUGGEST_FILES_MAX).map((f) => f.path) ?? null,
        };
      }),
    );
    const parent = card.parentId ? cards.find((c) => c.id === card.parentId) : null;
    const { output, generatedBy } = await this.d.ai.run('base-suggest', {
      card: JSON.stringify({
        title: card.title,
        type: card.type,
        branch: card.branchName,
        parentCard: parent?.title ?? null,
      }),
      candidates: JSON.stringify(candidates, null, 1),
    });
    if (!bases.some((b) => b.name === output.base)) {
      throw new AiError('ai_bad_output', 'The AI picked a branch that is not on the list.');
    }
    return { ...output, generatedBy };
  }

  /**
   * Bulk start's "Analyze order with AI": reads each card (title, type, Notion parent, content) and asks which cards
   * build on which. The answer is cleaned before it leaves: only ids of this batch, no self-links, one parent per card,
   * and no loops (the weakest link of a loop is dropped). Read-only.
   */
  async suggestStack(input: { cardIds: readonly string[] }): Promise<StackSuggestResult> {
    const all = listCards(this.d.store);
    const byKey = new Map(all.map((c) => [idKey(c.id), c] as const));
    const batch = [...new Set(input.cardIds.map(idKey))]
      .map((k) => byKey.get(k))
      .filter((c): c is (typeof all)[number] => c !== undefined);
    if (batch.length < 2) {
      throw new ActionError(400, 'too_few_cards', 'Pick at least two cards to order.');
    }
    const unread: string[] = [];
    const described = await Promise.all(
      batch.map(async (card) => {
        let content: string | null = null;
        if (this.d.cardContent) {
          try {
            const c = await this.d.cardContent.read(card, {});
            content = c.card.markdown.slice(0, STACK_CONTENT_CHARS);
          } catch {
            unread.push(card.id);
          }
        } else unread.push(card.id);
        const parent = card.parentId ? byKey.get(idKey(card.parentId)) : undefined;
        return {
          id: card.id,
          title: card.title,
          type: card.type,
          branch: card.branchName,
          notionParent: parent ? { id: parent.id, title: parent.title } : null,
          content,
        };
      }),
    );
    const { output, generatedBy } = await this.d.ai.run('stack-suggest', {
      cards: JSON.stringify(described, null, 1),
    });
    return {
      links: cleanStackLinks(
        batch.map((c) => c.id),
        output.links,
      ),
      summary: output.summary,
      generatedBy,
      unread,
    };
  }

  /** MR inbox "Merge order": the AI's suggested order to merge one repo's open MRs (see `suggestMrOrder`). */
  suggestMrOrder(input: { repoId: string; fresh?: boolean }): Promise<MrOrderResult> {
    return suggestMrOrder(
      { store: this.d.store, ai: this.d.ai, gitlab: (repoId) => this.gitlab(repoId) },
      input,
    );
  }

  /**
   * "Explain with AI" on a reviewer's thread: does the comment fit what the MR's commits and changes do, and what to
   * tell the reviewer. Read-only and needs no workspace; the thread is re-read from GitLab, never taken from the browser.
   * With a `question` it is a follow-up in the thread's "Ask AI" chat instead: the answer continues `history`.
   */
  /** What `@` can suggest in an MR's comment and chat boxes: changed files, the repo's files, the blob URL base. */
  async mentionFiles(repoId: string, iid: number): Promise<MrMentionFiles> {
    const mr = this.cachedMr(repoId, iid);
    return mentionFiles(this.mentionDeps(repoId), { ...mr, repoId });
  }

  private cachedMr(repoId: string, iid: number) {
    const mr = this.d.store.db
      .select()
      .from(mrs)
      .where(and(eq(mrs.repoId, repoId), eq(mrs.iid, iid)))
      .get();
    if (!mr) throw new ActionError(404, 'mr_not_found', 'This MR is not in the cache.');
    return mr;
  }

  private mentionDeps(repoId: string): MentionDeps {
    const wsId = this.d.workspaces.forRepo(repoId);
    return {
      svc: this.gitlab(repoId),
      host: this.d.host,
      ws: wsId ? this.d.workspaces.ref(wsId) : null,
    };
  }

  async threadExplain(input: {
    repoId: string;
    iid: number;
    discussionId: string;
    /** Extra context from the user; links in it are opened. */
    context?: string | undefined;
    question?: string | undefined;
    history?: readonly MrChatMessage[] | undefined;
    /** Files `@`-mentioned in the question: read and added to the prompt next to the links. */
    mentions?: readonly string[] | undefined;
    /** Picked in the thread's "Ask AI" panel; unset = Settings > AI (with its fallback). */
    agent?: AgentKind | undefined;
    model?: string | undefined;
    /** Follow-up only: saved turns kept before this question; fewer than saved = regenerate from there. */
    keep?: number | undefined;
    /** Follow-up only: files sent with the question. */
    files?: readonly ChatFileRef[] | undefined;
    /** Images go by name only (the picked agent cannot read them). */
    skipImages?: boolean | undefined;
  }): Promise<ThreadExplainResponse> {
    const mr = this.d.store.db
      .select()
      .from(mrs)
      .where(and(eq(mrs.repoId, input.repoId), eq(mrs.iid, input.iid)))
      .get();
    if (!mr) throw new ActionError(404, 'mr_not_found', 'This MR is not in the cache.');
    const svc = this.gitlab(input.repoId);
    const threads = await svc.getReviewDiscussions(input.iid).catch(mapGitlabError);
    const discussion = threads.find((t) => t.id === input.discussionId);
    if (!discussion)
      throw new ActionError(404, 'thread_not_found', 'This thread no longer exists.');
    const key: ThreadKey = {
      repoId: input.repoId,
      iid: input.iid,
      discussionId: input.discussionId,
    };
    const [diffs, compared] = await Promise.all([
      svc.getMrDiffs(input.iid).catch(() => null),
      svc.compare(mr.targetBranch, mr.sourceBranch).catch(() => null),
    ]);
    const code = discussion.position ? threadCode(discussion.position, diffs?.files ?? null) : null;
    const question = input.question?.trim();
    const linkText = question ?? input.context;
    const [opened, files] = await Promise.all([
      linkText
        ? openLinks(extractLinks(linkText), {
            http: this.d.http,
            gitlabHost: svc.host,
            gitlabItem: (path, kind, iid) => svc.getIssuable(path, kind, iid),
          })
        : Promise.resolve([]),
      input.mentions?.length
        ? mentionContext(this.mentionDeps(input.repoId), mr.sourceBranch, input.mentions)
        : Promise.resolve([]),
    ]);
    const refs = linkText
      ? await refContext(
          {
            svc,
            mrForBranch: (branch) =>
              this.d.store.db
                .select({ iid: mrs.iid })
                .from(mrs)
                .where(
                  and(
                    eq(mrs.repoId, input.repoId),
                    eq(mrs.sourceBranch, branch),
                    inArray(mrs.state, ['opened', 'locked']),
                  ),
                )
                .get()?.iid ?? null,
          },
          {
            mr,
            branches: extractBranchMentions(linkText),
            mrIids: [...extractMrRefs(linkText), ...sameRepoMrLinks(linkText, mr.webUrl)],
          },
        )
      : [];
    const links = [...opened, ...files, ...refs];
    const vars = explainThreadVars({
      mr,
      discussion,
      code,
      commits: (compared?.commits ?? []).map((c) => ({ id: c.id, message: c.message ?? c.title })),
      files: (diffs?.files ?? compared?.files ?? []).map((f) => ({ path: f.path, diff: f.diff })),
      discussions: threads,
      ...(input.context?.trim() ? { context: input.context.trim() } : {}),
      links,
    });
    const runOpts = input.agent ? { agent: { kind: input.agent, model: input.model } } : {};
    if (question) {
      const askedAt = Date.now();
      const chatFiles = [
        ...(input.history ?? []).flatMap((m) => (m.role === 'user' ? (m.files ?? []) : [])),
        ...(input.files ?? []),
      ];
      const attached =
        chatFiles.length && this.d.chatFiles
          ? await this.d.chatFiles.aiInput(chatFiles, { skipImages: input.skipImages })
          : { images: [], text: '' };
      const { output, generatedBy } = await this.d.ai.run(
        'explain-thread-chat',
        {
          mr: vars.mr!,
          thread: vars.thread!,
          code: vars.code!,
          commits: vars.commits!,
          changes: vars.changes!,
          comments: vars.comments!,
          links: vars.links!,
          question: withFiles(question, attached.text),
          history: renderChatHistory(input.history ?? []),
        },
        { ...runOpts, ...(attached.images.length ? { images: attached.images } : {}) },
      );
      const saved = this.threadChats.saveTurn(
        key,
        input.keep ?? Number.MAX_SAFE_INTEGER,
        question,
        askedAt,
        {
          role: 'assistant',
          text: output.answer,
          generatedBy,
        },
        input.files,
      );
      return { ...output, generatedBy, saved };
    }
    const { output, generatedBy } = await this.d.ai.run('explain-thread', vars, runOpts);
    const saved = this.threadChats.saveExplanation(key, { ...output, generatedBy });
    return { ...output, generatedBy, saved };
  }

  /** Branches and same-repo MRs my "Ask AI" messages referenced, for the agent's prompt. */
  private threadRefsForAgent(
    repoId: string,
    iid: number,
    conversation: readonly MrChatMessage[] | undefined,
  ): {
    refBranches?: string[];
    refMrs?: { iid: number; sourceBranch: string; targetBranch: string }[];
  } {
    const mine = (conversation ?? [])
      .filter((m) => m.role === 'user')
      .map((m) => m.text)
      .join('\n');
    if (!mine) return {};
    const branches = extractBranchMentions(mine);
    const iids = extractMrRefs(mine).filter((n) => n !== iid);
    const refMrs = iids.length
      ? this.d.store.db
          .select({ iid: mrs.iid, sourceBranch: mrs.sourceBranch, targetBranch: mrs.targetBranch })
          .from(mrs)
          .where(and(eq(mrs.repoId, repoId), inArray(mrs.iid, iids)))
          .all()
      : [];
    return {
      ...(branches.length ? { refBranches: branches } : {}),
      ...(refMrs.length ? { refMrs } : {}),
    };
  }

  /** The thread's saved "Ask AI" conversation; null when none (or its MR finished more than 14 days ago). */
  threadChat(key: ThreadKey): ThreadChatState | null {
    return this.threadChats.get(key);
  }

  /**
   * A pasted MR link's unresolved reviewer threads, with the AI verdict of each one that has one, as a markdown file
   * for a chat ("Bring its unresolved threads"). The MR must be in the cache.
   */
  async mrThreadsBrief(url: string): Promise<{
    repoId: string;
    iid: number;
    title: string;
    threads: number;
    markdown: string;
  }> {
    const want = parseMrUrl(url);
    if (!want) throw new ActionError(422, 'not_mr_url', 'This is not a merge request link.');
    const mr = this.d.store.db
      .select()
      .from(mrs)
      .where(eq(mrs.iid, want.iid))
      .all()
      .find((m) => {
        const at = m.webUrl ? parseMrUrl(m.webUrl) : null;
        return at?.project === want.project && at.iid === want.iid;
      });
    if (!mr) throw new ActionError(404, 'mr_not_found', 'This MR is not in the cache.');
    const threads = (
      await this.gitlab(mr.repoId).getReviewDiscussions(mr.iid).catch(mapGitlabError)
    ).filter((t) => t.resolvable && !t.resolved);
    const markdown = mrThreadsMarkdown({
      mr: {
        iid: mr.iid,
        title: mr.title,
        sourceBranch: mr.sourceBranch,
        targetBranch: mr.targetBranch,
        webUrl: mr.webUrl,
      },
      threads,
      verdict: (discussionId) =>
        this.threadChats.get({ repoId: mr.repoId, iid: mr.iid, discussionId })?.explanation ?? null,
    });
    return { repoId: mr.repoId, iid: mr.iid, title: mr.title, threads: threads.length, markdown };
  }

  /** Drops saved "Ask AI" conversations of MRs merged or closed more than 14 days ago, then files none holds. */
  sweepThreadChats(): number {
    const n = this.threadChats.sweep();
    if (this.d.chatFiles) {
      void this.d.chatFiles
        .sweep(this.threadChats.fileIds())
        .catch((e: unknown) => this.d.log.warn({ err: e }, 'chat file sweep failed'));
    }
    return n;
  }

  /**
   * "Review / Fix with agent" on a reviewer's thread: the agent session already working on this MR continues with
   * the thread (unless `newSession`), else a NEW session on the MR's branch, primed with the thread, the code it was
   * left on and its attachments. The thread is re-read from GitLab here, never taken from the browser.
   */
  async threadAgent(input: {
    repoId: string;
    iid: number;
    discussionId: string;
    mode: ThreadAgentMode;
    agent?: AgentKind | undefined;
    model?: string | undefined;
    /** The thread's "Ask AI" chat so far, handed to the agent as context. */
    conversation?: readonly MrChatMessage[] | undefined;
    /** Start a fresh session even when one already works on this MR. */
    newSession?: boolean | undefined;
    /** Files `@`-mentioned in the chat: listed in the prompt for the agent to open. */
    mentions?: readonly string[] | undefined;
  }): Promise<{
    workspaceId: string;
    sessionId: string;
    branch: string;
    attachments: number;
    failedAttachments: number;
    /** The MR's running session took the thread; no new session was started. */
    reused: boolean;
  }> {
    const repoWorkspaceId = this.d.workspaces.forRepo(input.repoId);
    if (!repoWorkspaceId) {
      throw new ActionError(
        409,
        'no_workspace',
        'No Cockpit workspace is linked to this repository. Add one in Settings → Workspaces.',
      );
    }
    const mr = this.d.store.db
      .select()
      .from(mrs)
      .where(and(eq(mrs.repoId, input.repoId), eq(mrs.iid, input.iid)))
      .get();
    if (!mr) throw new ActionError(404, 'mr_not_found', 'This MR is not in the cache.');

    const svc = this.gitlab(input.repoId);
    const threads = await svc.getReviewDiscussions(input.iid).catch(mapGitlabError);
    const discussion = threads.find((t) => t.id === input.discussionId);
    if (!discussion)
      throw new ActionError(404, 'thread_not_found', 'This thread no longer exists.');
    // The code is context: without the diff the agent still gets the path and line.
    const diffs = await svc.getMrDiffs(input.iid).catch(() => null);
    const code = discussion.position ? threadCode(discussion.position, diffs?.files ?? null) : null;

    const workspaceId = await this.holderOf(repoWorkspaceId, mr.sourceBranch);
    const { synced } = await this.ensureBranch(workspaceId, mr.sourceBranch);
    const ref = this.d.workspaces.ref(workspaceId);

    const { attachments, failed } = await this.threadAttachments(
      svc,
      ref,
      workspaceId,
      input.repoId,
      input.iid,
      discussion,
    );

    const chatFiles = await this.chatFilesToWorkspace(
      ref,
      workspaceId,
      input.discussionId,
      `${input.repoId}!${input.iid}#${input.discussionId}`,
      input.conversation,
    );
    attachments.push(...chatFiles);

    const prompt = threadPrompt({
      mode: input.mode,
      mr: {
        iid: mr.iid,
        title: mr.title,
        sourceBranch: mr.sourceBranch,
        targetBranch: mr.targetBranch,
        webUrl: mr.webUrl,
      },
      discussion,
      code,
      attachments,
      failedAttachments: failed,
      branchSynced: synced,
      ...(input.conversation?.length ? { conversation: input.conversation } : {}),
      ...(input.mentions?.length ? { mentions: input.mentions } : {}),
      ...this.threadRefsForAgent(input.repoId, mr.iid, input.conversation),
    });
    const existing = input.newSession
      ? undefined
      : await this.mrConversation(input.repoId, input.iid, workspaceId, input.agent);
    const s =
      existing ??
      (await this.d.sessions.startPreferred(workspaceId, {
        ...(input.agent ? { kind: input.agent } : {}),
        ...(input.model ? { model: input.model } : {}),
      }));
    this.d.sessions.linkMr(s.id, {
      repoId: input.repoId,
      iid: input.iid,
      discussionId: input.discussionId,
      title: mr.title.slice(0, 300),
    });
    await this.d.sessions.prompt(s.id, prompt);
    return {
      workspaceId,
      sessionId: s.id,
      branch: mr.sourceBranch,
      attachments: attachments.length,
      failedAttachments: failed.length,
      reused: !!existing,
    };
  }

  /** Files sent in an "Ask AI" chat, saved into the workspace for the agent: their paths. */
  private async chatFilesToWorkspace(
    ref: WsRef,
    workspaceId: string,
    group: string,
    refId: string,
    conversation: readonly MrChatMessage[] | undefined,
  ): Promise<string[]> {
    const refs = (conversation ?? []).flatMap((m) => (m.role === 'user' ? (m.files ?? []) : []));
    if (!refs.length || !this.d.chatFiles) return [];
    const paths: string[] = [];
    for (const f of await this.d.chatFiles.contents(refs)) {
      try {
        const { path } = await this.d.host.wsSaveAttachment(
          ref,
          group,
          `${f.ref.id.slice(0, 8)}-${f.ref.name}`,
          f.bytes.toString('base64'),
        );
        paths.push(path);
      } catch (e) {
        this.d.log.warn({ err: (e as Error).message }, 'chat file copy failed');
      }
    }
    if (paths.length) this.d.onAttachments?.({ group, workspaceId, kind: 'thread', refId });
    return paths;
  }

  /** Downloads a thread's GitLab uploads into the workspace: saved paths, and the URLs that failed. */
  private async threadAttachments(
    svc: GitlabService,
    ref: WsRef,
    workspaceId: string,
    repoId: string,
    iid: number,
    discussion: ReviewDiscussion,
  ): Promise<{ attachments: string[]; failed: string[] }> {
    const attachments: string[] = [];
    const failed: string[] = [];
    for (const u of extractUploads(discussion.notes.map((n) => n.body))) {
      try {
        const bytes = await svc.downloadUpload(u.secret, u.filename);
        const { path } = await this.d.host.wsSaveAttachment(
          ref,
          discussion.id,
          `${u.secret.slice(0, 8)}-${u.filename}`,
          bytes.toString('base64'),
        );
        attachments.push(path);
        this.d.onAttachments?.({
          group: discussion.id,
          workspaceId,
          kind: 'thread',
          refId: `${repoId}!${iid}#${discussion.id}`,
        });
      } catch (e) {
        this.d.log.warn({ err: (e as Error).message }, 'thread attachment download failed');
        failed.push(u.url);
      }
    }
    return { attachments, failed };
  }

  /**
   * "Fix all threads" on an MR: every selected unresolved thread goes to ONE agent session on the MR's branch (the
   * MR's running session continues unless `newSession`). The agent summarizes them, grills the user on open decisions
   * when `grill`, then fixes them together. Threads are re-read from GitLab, never taken from the browser.
   */
  async threadsAgent(input: {
    repoId: string;
    iid: number;
    discussionIds: readonly string[];
    grill: boolean;
    agent?: AgentKind | undefined;
    model?: string | undefined;
    newSession?: boolean | undefined;
    /** The user's notes for the agent; their GitLab uploads (any file) are downloaded into the workspace. */
    notes?: string | undefined;
  }): Promise<{
    workspaceId: string;
    sessionId: string;
    branch: string;
    threads: number;
    attachments: number;
    failedAttachments: number;
    reused: boolean;
  }> {
    const repoWorkspaceId = this.d.workspaces.forRepo(input.repoId);
    if (!repoWorkspaceId) {
      throw new ActionError(
        409,
        'no_workspace',
        'No Cockpit workspace is linked to this repository. Add one in Settings → Workspaces.',
      );
    }
    const mr = this.d.store.db
      .select()
      .from(mrs)
      .where(and(eq(mrs.repoId, input.repoId), eq(mrs.iid, input.iid)))
      .get();
    if (!mr) throw new ActionError(404, 'mr_not_found', 'This MR is not in the cache.');

    const svc = this.gitlab(input.repoId);
    const wanted = new Set(input.discussionIds);
    const threads = (await svc.getReviewDiscussions(input.iid).catch(mapGitlabError)).filter(
      (t) => wanted.has(t.id) && t.resolvable && !t.resolved,
    );
    if (threads.length === 0) {
      throw new ActionError(404, 'threads_not_found', 'None of these threads is still open.');
    }
    const diffs = await svc.getMrDiffs(input.iid).catch(() => null);

    const workspaceId = await this.holderOf(repoWorkspaceId, mr.sourceBranch);
    const { synced } = await this.ensureBranch(workspaceId, mr.sourceBranch);
    const ref = this.d.workspaces.ref(workspaceId);

    const batch = [];
    for (const discussion of threads) {
      const files = await this.threadAttachments(
        svc,
        ref,
        workspaceId,
        input.repoId,
        input.iid,
        discussion,
      );
      batch.push({
        discussion,
        code: discussion.position ? threadCode(discussion.position, diffs?.files ?? null) : null,
        attachments: files.attachments,
        failed: files.failed,
      });
    }

    const existing = input.newSession
      ? undefined
      : await this.mrConversation(input.repoId, input.iid, workspaceId, input.agent);
    const s =
      existing ??
      (await this.d.sessions.startPreferred(workspaceId, {
        ...(input.agent ? { kind: input.agent } : {}),
        ...(input.model ? { model: input.model } : {}),
      }));
    this.d.sessions.linkMr(s.id, {
      repoId: input.repoId,
      iid: input.iid,
      title: mr.title.slice(0, 300),
    });
    const notes = input.notes?.trim() ?? '';
    const noted = await this.noteAttachments(input.repoId, ref, workspaceId, s.id, notes);
    const prompt = threadsBatchPrompt({
      mr: {
        iid: mr.iid,
        title: mr.title,
        sourceBranch: mr.sourceBranch,
        targetBranch: mr.targetBranch,
        webUrl: mr.webUrl,
      },
      threads: batch,
      branchSynced: synced,
      grill: input.grill,
      notes,
      noteAttachments: noted.attachments,
      failedNoteAttachments: noted.failed,
    });
    await this.d.sessions.prompt(s.id, prompt);
    return {
      workspaceId,
      sessionId: s.id,
      branch: mr.sourceBranch,
      threads: batch.length,
      attachments: batch.reduce((n, t) => n + t.attachments.length, 0),
      failedAttachments: batch.reduce((n, t) => n + t.failed.length, 0),
      reused: !!existing,
    };
  }

  /** The MR's own agent session, still running in this worktree and of the picked agent: it continues. */
  private async mrConversation(
    repoId: string,
    iid: number,
    workspaceId: string,
    agent: AgentKind | undefined,
  ): Promise<SessionView | undefined> {
    return (await this.d.sessions.list())
      .filter(
        (x) =>
          x.mr?.repoId === repoId &&
          x.mr.iid === iid &&
          x.workspaceId === workspaceId &&
          isConversationKind(x.kind) &&
          (!agent || x.kind === agent) &&
          (x.state !== 'exited' || x.restorable === true),
      )
      .sort((a, b) => b.startedAt - a.startedAt)[0];
  }

  /**
   * "Make more changes" on a draft MR: a NEW agent session on the MR's branch with the user's brief (instructions,
   * Figma links, files). The agent plans first, then adds commits; it never pushes, so the user can
   * review and test before anything reaches the MR. The MR is re-read from GitLab: only an open draft qualifies.
   */
  async mrRevise(input: ReviseBrief & { repoId: string; iid: number }): Promise<ReviseResult> {
    const workspaceId = this.reviseWorkspace(input.repoId);
    const mr = this.d.store.db
      .select()
      .from(mrs)
      .where(and(eq(mrs.repoId, input.repoId), eq(mrs.iid, input.iid)))
      .get();
    if (!mr) throw new ActionError(404, 'mr_not_found', 'This MR is not in the cache.');
    const live = await this.gitlab(input.repoId).getMrDetail(input.iid).catch(mapGitlabError);
    if (live.state !== 'opened' || !live.draft) {
      throw new ActionError(
        409,
        'mr_not_draft',
        live.state !== 'opened'
          ? `This MR is ${live.state} in GitLab. Make more changes is only for draft MRs.`
          : 'This MR is ready for review in GitLab. Make more changes is only for draft MRs.',
      );
    }
    const card = this.linkedCard(input.repoId, input.iid);
    const refId = `${input.repoId}!${input.iid}`;
    const r = await this.reviseOnBranch(workspaceId, input, {
      mr: { iid: live.iid, title: live.title, webUrl: live.webUrl ?? mr.webUrl },
      branch: live.sourceBranch,
      base: live.targetBranch,
      card,
      figmaOwner: card?.id ?? `mr:${refId}`,
      attachmentsFor: { kind: 'mr', refId },
      stackedChildren: stackedChildrenOf(this.d.store, input.repoId, live.sourceBranch),
    });
    this.d.sessions.linkMr(r.sessionId, {
      repoId: input.repoId,
      iid: input.iid,
      title: live.title.slice(0, 300),
    });
    return r;
  }

  /**
   * "Propose changes" on Create MR: the same brief as Make more changes, on a branch that has no MR yet. The session
   * works on that branch only (no branch picker, no new branch), adds commits and never pushes.
   */
  async branchRevise(
    input: ReviseBrief & { repoId: string; branch: string },
  ): Promise<ReviseResult> {
    if (!isSafeBranchName(input.branch)) {
      throw new ActionError(422, 'bad_ref', 'Unsafe branch name.');
    }
    const workspaceId = this.reviseWorkspace(input.repoId);
    const base = this.d.config.getRepo(input.repoId)?.baseBranch ?? 'main';
    const c = cardForBranch(this.d.store, input.branch, input.repoId)?.card ?? null;
    const card = c ? { id: c.id, title: c.title, url: c.url ?? null } : null;
    return this.reviseOnBranch(workspaceId, input, {
      mr: null,
      branch: input.branch,
      base,
      card,
      figmaOwner: card?.id ?? `branch:${input.repoId}:${input.branch}`,
      // Kept until the card is done; without a card, the generic attachment cleanup takes them.
      attachmentsFor: card ? { kind: 'card', refId: card.id } : null,
      stackedChildren: stackedChildrenOf(this.d.store, input.repoId, input.branch),
    });
  }

  /**
   * "Resolve with an AI session": a session on a stacked child whose parent got new commits. It rebases the child's
   * own commits onto the parent's new head in plan mode, and force-pushes (with a lease) only after approval.
   */
  async restackSession(input: {
    repoId: string;
    child: { iid: number | null; branch: string; tip: string };
    parent: { iid: number | null; branch: string };
    oldBase: string | null;
    conflicts: readonly string[];
    analyzerErrors?: readonly string[];
    grandchildren: readonly string[];
    agent?: AgentKind | undefined;
    /** The user's notes for the agent; their GitLab uploads (any file) are downloaded into the workspace. */
    notes?: string | undefined;
  }): Promise<{ workspaceId: string; sessionId: string; branch: string }> {
    if (!isSafeBranchName(input.child.branch) || !isSafeBranchName(input.parent.branch)) {
      throw new ActionError(422, 'bad_ref', 'Unsafe branch name.');
    }
    const workspaceId = await this.holderOf(this.reviseWorkspace(input.repoId), input.child.branch);
    const ref = this.d.workspaces.ref(workspaceId);
    if ((await this.d.host.wsStatus(ref)).dirty.length > 0) {
      throw new ActionError(
        409,
        'ws_dirty',
        'The working tree has uncommitted changes: commit, stash or discard them first.',
        { workspaceId },
      );
    }
    await this.ensureBranch(workspaceId, input.child.branch);
    const agent = input.agent ?? this.d.sessions.preferredKind();
    const s = await this.d.sessions.startPreferred(workspaceId, { kind: agent });
    if (agent === 'cursor') await new Promise((r) => setTimeout(r, 2_500));
    const notes = input.notes?.trim() ?? '';
    const { attachments, failed } = await this.noteAttachments(
      input.repoId,
      ref,
      workspaceId,
      s.id,
      notes,
    );
    await this.d.sessions.prompt(
      s.id,
      stackRestackPrompt({
        child: { iid: input.child.iid, branch: input.child.branch },
        parent: input.parent,
        oldBase: input.oldBase,
        childTip: input.child.tip,
        conflicts: input.conflicts,
        analyzerErrors: input.analyzerErrors ?? [],
        grandchildren: input.grandchildren,
        notes,
        attachments,
        failedAttachments: failed,
      }),
    );
    if (input.child.iid !== null) {
      const mr = this.d.store.db
        .select({ title: mrs.title })
        .from(mrs)
        .where(and(eq(mrs.repoId, input.repoId), eq(mrs.iid, input.child.iid)))
        .get();
      this.d.sessions.linkMr(s.id, {
        repoId: input.repoId,
        iid: input.child.iid,
        title: (mr?.title ?? input.child.branch).slice(0, 300),
        restackLease: { branch: input.child.branch, tip: input.child.tip },
      });
    }
    return { workspaceId, sessionId: s.id, branch: input.child.branch };
  }

  /** Downloads the GitLab uploads (any file) in the user's notes into the session's attachment folder. */
  private async noteAttachments(
    repoId: string,
    ref: WsRef,
    workspaceId: string,
    sessionId: string,
    notes: string,
  ): Promise<{ attachments: string[]; failed: string[] }> {
    const attachments: string[] = [];
    const failed: string[] = [];
    const uploads = notes ? extractUploads([notes]) : [];
    if (uploads.length === 0) return { attachments, failed };
    const svc = this.gitlab(repoId);
    const group = attachmentGroup(sessionId);
    for (const u of uploads) {
      try {
        const bytes = await svc.downloadUpload(u.secret, u.filename);
        const { path } = await this.d.host.wsSaveAttachment(
          ref,
          group,
          `${u.secret.slice(0, 8)}-${u.filename}`,
          bytes.toString('base64'),
        );
        attachments.push(path);
      } catch (e) {
        this.d.log.warn({ err: (e as Error).message }, 'note attachment download failed');
        failed.push(u.url);
      }
    }
    if (attachments.length > 0) {
      this.d.onAttachments?.({ group, workspaceId, kind: 'session', refId: sessionId });
    }
    return { attachments, failed };
  }

  private reviseWorkspace(repoId: string): string {
    const workspaceId = this.d.workspaces.forRepo(repoId);
    if (!workspaceId) {
      throw new ActionError(
        409,
        'no_workspace',
        'No Cockpit workspace is linked to this repository. Add one in Settings → Workspaces.',
      );
    }
    return workspaceId;
  }

  /** Puts the workspace on `branch`, saves the brief and starts the agent with the revise prompt. */
  private async reviseOnBranch(
    repoWorkspaceId: string,
    input: ReviseBrief,
    t: {
      mr: { iid: number; title: string; webUrl: string | null } | null;
      branch: string;
      base: string;
      card: { id: string; title: string; url: string | null } | null;
      figmaOwner: string;
      attachmentsFor: { kind: 'mr' | 'card'; refId: string } | null;
      stackedChildren?: string[];
    },
  ): Promise<ReviseResult> {
    // Checked before anything changes on disk.
    const mine = (input.attachments ?? []).map((a, n) => ({ ...decodeAttachment(a), n: n + 1 }));
    const agent = input.agent ?? this.d.sessions.preferredKind();
    // Figma first: every node is read through the bridge, so a closed Figma stops here, before the branch moves.
    const figma = await this.figmaTargets(
      t.figmaOwner,
      null,
      dialogFigma(input),
      input.extraPrompt ?? null,
    );

    const workspaceId = await this.holderOf(repoWorkspaceId, t.branch);
    const ref = this.d.workspaces.ref(workspaceId);
    const dirty = (await this.d.host.wsStatus(ref)).dirty.length > 0;
    if (dirty) {
      throw new ActionError(
        409,
        'ws_dirty',
        'The working tree has uncommitted changes: commit, stash or discard them first.',
        { workspaceId },
      );
    }
    const { synced } = await this.ensureBranch(workspaceId, t.branch);

    const group = createHash('sha256')
      .update(`revise:${workspaceId}:${t.branch}:${Date.now()}`)
      .digest('hex')
      .slice(0, 16);
    const attachments: { path: string; source: BriefSource; label: string }[] = [];
    const failed: string[] = [];
    await this.saveBrief(ref, group, {
      figmaTargets: figma,
      mine,
      attachments,
      failed,
    });
    if (attachments.length > 0 && t.attachmentsFor) {
      this.d.onAttachments?.({ group, workspaceId, ...t.attachmentsFor });
    }

    const s = await this.d.sessions.startPreferred(workspaceId, {
      kind: agent,
      ...(input.model ? { model: input.model } : {}),
      ...(ENGINE_CAPS[agent].mcp ? { figma: { write: input.figmaWrite === true } } : {}),
    });
    this.d.sessions.addFigma(s.id, figma.map(figmaLinkOf));
    // The tools are described to the agent only when the dialog picked them; left empty = not wanted.
    const figmaTools =
      ENGINE_CAPS[agent].mcp &&
      (input.figmaWrite === true || attachments.some((f) => f.source === 'figma'))
        ? { write: input.figmaWrite === true }
        : null;
    // Cursor runs in its TUI, which needs a moment to draw before the first prompt.
    if (agent === 'cursor') await new Promise((r) => setTimeout(r, 2_500));
    await this.d.sessions.prompt(
      s.id,
      mrRevisePrompt({
        mr: t.mr,
        branch: t.branch,
        base: t.base,
        card: t.card ? { title: t.card.title, url: t.card.url } : null,
        branchSynced: synced,
        extraPrompt: input.extraPrompt ?? null,
        attachments,
        failedAttachments: failed,
        figma: figmaTools,
        figmaLabels: figma.map(figmaLinkOf),
        skipped: skippedTools({
          figma: !!figmaTools || attachments.some((f) => f.source === 'figma'),
        }),
        stackedChildren: t.stackedChildren ?? [],
      }),
      [],
      { figmaRead: true },
    );
    return {
      workspaceId,
      sessionId: s.id,
      branch: t.branch,
      attachments: attachments.length,
      failedAttachments: failed.length,
    };
  }

  /** The Notion card linked to an MR (a non-conflicting link first), or null. */
  private linkedCard(
    repoId: string,
    iid: number,
  ): { id: string; title: string; url: string | null } | null {
    const rows = this.d.store.db
      .select()
      .from(links)
      .where(and(eq(links.repoId, repoId), eq(links.mrIid, iid)))
      .all()
      .sort((a, b) => Number(a.conflict) - Number(b.conflict));
    if (rows.length === 0) return null;
    const cards = new Map(listCards(this.d.store).map((c) => [idKey(c.id), c] as const));
    for (const r of rows) {
      const c = cards.get(idKey(r.cardId));
      if (c) return { id: c.id, title: c.title, url: c.url ?? null };
    }
    return null;
  }

  /** What Start with agent will send from the Notion card, for the dialog. */
  async cardContentPreview(
    cardId: string,
    opts: { force?: boolean } = {},
  ): Promise<CardContentPreview> {
    const card = listCards(this.d.store).find((c) => c.id === cardId);
    if (!card) throw new ActionError(404, 'card_not_found', 'Card not found.');
    if (!this.d.cardContent)
      throw new ActionError(409, 'notion_not_configured', 'Notion is not configured.');
    const c = await this.d.cardContent.read(card, opts).catch((e: unknown) => {
      throw new ActionError(
        502,
        'card_unreadable',
        `Could not read the card from Notion: ${(e as Error).message}`,
      );
    });
    return {
      excerpt: c.card.markdown.slice(0, PREVIEW_CHARS),
      chars: c.card.markdown.length,
      truncated: c.card.truncated,
      imageCount: c.assets.filter((a) => a.kind === 'image').length,
      fileCount: c.assets.filter((a) => a.kind === 'file').length,
      parent: c.parent ? { title: c.parent.title, chars: c.parent.markdown.length } : null,
      parentError: c.parentError,
      links: [...new Set([...c.card.links, ...(c.parent?.links ?? [])])].slice(0, 20),
    };
  }

  /**
   * Saves what the user put in a brief (Start dialog, Make more changes) next to the workspace for the agent: Figma
   * node specs and renders, and the user's own files. Appends to `attachments` / `failed`.
   */
  private async saveBrief(
    ref: WsRef,
    group: string,
    i: {
      figmaTargets: readonly FigmaTarget[];
      mine: readonly (CardStartAttachment & { n: number })[];
      attachments: { path: string; source: BriefSource; label: string }[];
      failed: string[];
    },
  ): Promise<void> {
    // Bridge only: a node that cannot be read live stops the start (no snapshot, no other source).
    for (const t of i.figmaTargets) {
      const where = `@figma:${t.label} = Figma node ${t.nodeId}${t.where ? ` (${t.where})` : ''}`;
      let files: Awaited<ReturnType<typeof saveFigmaNode>>;
      try {
        files = await saveFigmaNode(
          this.d.figma!,
          (n, b) => this.d.host.wsSaveAttachment(ref, group, n, b),
          t,
        );
      } catch (e) {
        if (e instanceof ActionError) {
          throw new ActionError(e.status, e.code, `${where}: ${e.message}`, e.details);
        }
        throw e;
      }
      i.attachments.push({ path: files.spec, source: 'figma', label: `${where}: full spec` });
      if (files.image) {
        i.attachments.push({
          path: files.image,
          source: 'figma',
          label: `${where}: rendered image`,
        });
      } else {
        i.failed.push(`${where} image (Figma did not render it)`);
      }
    }
    for (const m of i.mine) {
      try {
        const { path } = await this.d.host.wsSaveAttachment(
          ref,
          group,
          `user-${m.n}-${m.name}`,
          m.dataBase64,
        );
        i.attachments.push({ path, source: 'mine', label: m.name });
      } catch (e) {
        i.failed.push(`${m.name} (${(e as Error).message})`);
      }
    }
  }

  async cardStart(input: {
    cardId: string;
    workspaceId: string;
    base: string;
    agent: AgentKind | null;
    /** Legacy spelling of `existing: 'replace'`. */
    replace?: boolean;
    /** The card's branch already exists: reset it to the base, or check it out as it is. Unset = refuse. */
    existing?: ExistingBranch;
    extraPrompt?: string;
    attachments?: readonly CardStartAttachment[];
    /** Legacy newline-separated form of `figmaLinks`. */
    figmaUrl?: string;
    /** Figma node links typed in the Start dialog, labelled, on top of the card's own. */
    figmaLinks?: readonly FigmaLink[];
    /** "Agent may edit Figma": the Claude session also gets the Figma bridge edit tools. */
    figmaWrite?: boolean;
    /** Notion docs picked or linked in the Start dialog, labelled for `@notion:<label>`. */
    notionDocs?: readonly NotionDocLink[];
    /**
     * 'auto' (bulk start): when the workspace is busy (an agent runs there, or it has uncommitted changes), the card
     * gets a git worktree of its own instead, so several agents can work at once.
     */
    worktree?: 'auto';
    /**
     * Stacked start (from the start queue): `base` is the branch of another card, which the offered bases may not list
     * (a local branch, or pushed moments ago).
     */
    stackedOn?: { title: string; branch: string };
    /**
     * Replaces the card's own branch name, when that one breaks a git rule (a Notion formula ending in ".", say). The
     * branch is then linked to the card, since the formula no longer matches it.
     */
    branchName?: string;
    /** The dialog's id for this start: each step is sent as a `card.start.progress` event with it. */
    progressId?: string;
    /**
     * The card's running agent session the user chose to stop for this start. Without it, a running session of the card
     * refuses the start (`card_session_running`), so the dialog can ask: stop it, or go to it.
     */
    replaceSession?: string;
    /** "Grill me first": the first prompt carries the interview rules, so the agent asks before it plans. */
    grill?: boolean;
  }): Promise<{
    branch: string;
    sessionId: string | null;
    workspaceId: string;
    worktree: boolean;
    /** Moving the card to In Progress, after the start. Null when the server cannot write Notion here. */
    status: CardStartStatus | null;
  }> {
    const progress = (stage: CardStartStage, detail?: string) => {
      if (!input.progressId) return;
      this.d.bus?.emit({
        type: 'card.start.progress',
        startId: input.progressId,
        stage,
        ...(detail ? { detail: detail.slice(0, 255) } : {}),
      });
    };
    const markStarted = async (): Promise<CardStartStatus | null> => {
      if (!this.d.markInProgress) return null;
      progress('status');
      return this.d.markInProgress(input.cardId);
    };
    progress('checking');
    const card = listCards(this.d.store).find((c) => c.id === input.cardId);
    if (!card) throw new ActionError(404, 'card_not_found', 'Card not found.');
    const override = input.branchName?.trim() || undefined;
    const branch = override ?? card.branchName?.trim();
    if (!branch)
      throw new ActionError(409, 'no_branch_formula', 'This card has no Branch formula.');
    if (override && !isSafeBranchName(override)) {
      throw new ActionError(422, 'invalid_branch', 'invalid branch name');
    }
    if (!input.stackedOn && !this.bases(input.workspaceId).some((b) => b.name === input.base)) {
      throw new ActionError(422, 'invalid_base', 'Pick one of the offered base branches.');
    }
    // Checked before anything changes on disk: a bad file must not leave a half-started card.
    const mine = (input.attachments ?? []).map((a, n) => ({ ...decodeAttachment(a), n: n + 1 }));
    // The card body: a Notion failure never blocks the start, the agent is told and can ask. Read before the branch
    // moves, so its Figma links are checked with the dialog's.
    let content: CardContent | null = null;
    let bodyError: string | null = this.d.cardContent ? null : 'Notion is not configured';
    if (input.agent && this.d.cardContent) {
      progress('card');
      try {
        content = await this.d.cardContent.read(card);
      } catch (e) {
        bodyError = (e as Error).message;
        this.d.log.warn({ cardId: card.id, err: bodyError }, 'card start: body unreadable');
      }
    }

    // Figma: every node is read through the bridge only; a closed Figma or an unknown label stops here.
    const figma = input.agent
      ? await this.figmaTargets(card.id, content, dialogFigma(input), input.extraPrompt ?? null)
      : [];
    // Notion docs: one that cannot be read, or an unknown `@notion:` label, stops here.
    const notion = input.agent
      ? await readNotionDocs(this.d.notionDocs, input.notionDocs ?? [], input.extraPrompt ?? null)
      : [];
    // One agent per card: a running one is stopped only when the user said so.
    const running = (await this.d.sessions.list()).find(
      (s) => s.cardId === card.id && AGENT_KIND_SET.has(s.kind) && s.state !== 'exited',
    );
    if (running) {
      if (input.replaceSession !== running.id) {
        throw new ActionError(
          409,
          'card_session_running',
          'An agent session is already working on this card.',
          { sessionId: running.id, workspaceId: running.workspaceId, startedAt: running.startedAt },
        );
      }
      await this.d.sessions.kill(running.id);
    }
    let workspaceId = input.workspaceId;
    let started: { replaced: boolean; reused?: boolean };
    const existing = input.existing ?? (input.replace ? 'replace' : undefined);
    const fromBase = existing === 'reuse' ? branch : input.base;
    const home = this.d.workspaces.get(input.workspaceId);
    const kept = await this.worktreeOnBranch(home.parentId ?? home.id, branch, running?.id);
    const isolate =
      !!kept || (input.worktree === 'auto' && (await this.busy(input.workspaceId, running?.id)));
    if (kept) {
      // The card's own worktree from an earlier start: replace / reuse happen there.
      progress('worktree', kept.name);
      started = await this.d.host.wsStartBranch(
        this.d.workspaces.ref(kept.id),
        branch,
        input.base,
        existing,
      );
      workspaceId = kept.id;
    } else if (isolate) {
      progress('worktree', fromBase);
      const wt = await this.d.workspaces.addWorktree(
        input.workspaceId,
        branch,
        input.base,
        existing,
      );
      workspaceId = wt.workspace.id;
      started = wt;
    } else {
      await this.refuseWhileAgentRuns(input.workspaceId, running?.id);
      progress('branch', fromBase);
      started = await this.d.host.wsStartBranch(
        this.d.workspaces.ref(input.workspaceId),
        branch,
        input.base,
        existing,
      );
    }
    const done = { branch, workspaceId, worktree: isolate };
    if (override && override !== card.branchName?.trim()) {
      const repoId = this.d.workspaces.get(input.workspaceId).repoId;
      if (repoId) setCardLink(this.d.config, repoId, branch, card.id);
    }
    if (!input.agent) {
      const status = await markStarted();
      progress('done');
      return { ...done, sessionId: null, status };
    }

    const ref = this.d.workspaces.ref(workspaceId);
    const group = createHash('sha256')
      .update(`${card.id}:${Date.now()}`)
      .digest('hex')
      .slice(0, 16);
    const attachments: { path: string; source: BriefSource; label: string }[] = [];
    const failed: string[] = [];
    if (content && this.d.cardContent && content.assets.length > 0) {
      progress('assets', String(content.assets.length));
      const dl = await this.d.cardContent.downloadAssets(content);
      for (const f of dl.failed)
        failed.push(`${f.ref.kind} ${f.ref.n} from the card (${f.reason})`);
      for (const a of dl.ok) {
        try {
          const { path } = await this.d.host.wsSaveAttachment(ref, group, a.name, a.dataBase64);
          attachments.push({
            path,
            source: 'card',
            label: `[${a.ref.kind} ${a.ref.n}]${a.ref.caption ? ` ${a.ref.caption}` : ''}`,
          });
        } catch (e) {
          failed.push(`${a.ref.kind} ${a.ref.n} from the card (${(e as Error).message})`);
        }
      }
    }
    let fullCardPath: string | null = null;
    if (content?.full) {
      try {
        const { path } = await this.d.host.wsSaveAttachment(
          ref,
          group,
          'card-full.md',
          Buffer.from(`# ${card.title}\n\n${content.full}\n`).toString('base64'),
        );
        fullCardPath = path;
        attachments.push({ path, source: 'card', label: 'the whole card body' });
      } catch (e) {
        failed.push(`the whole card body (${(e as Error).message})`);
      }
    }
    progress('brief');
    await this.saveBrief(ref, group, {
      figmaTargets: figma,
      mine,
      attachments,
      failed,
    });
    const notionSaved =
      notion.length > 0 && this.d.notionDocs
        ? await saveNotionDocs(this.d.notionDocs, notion, (n, b) =>
            this.d.host.wsSaveAttachment(ref, group, n, b),
          )
        : null;
    if (notionSaved) {
      attachments.push(...notionSaved.attachments);
      failed.push(...notionSaved.failed);
    }
    if (attachments.length > 0)
      this.d.onAttachments?.({
        group,
        workspaceId: workspaceId,
        kind: 'card',
        refId: card.id,
      });

    progress('agent', AGENT_LABELS[input.agent]);
    const s = await this.d.sessions.start(
      {
        workspaceId: workspaceId,
        kind: input.agent,
        cols: 100,
        rows: 30,
        ...(ENGINE_CAPS[input.agent].mcp ? { figma: { write: input.figmaWrite === true } } : {}),
      },
      { id: card.id, title: card.title },
    );
    this.d.sessions.addFigma(s.id, figma.map(figmaLinkOf));
    if (notionSaved) this.d.sessions.addNotion(s.id, notionSaved.session);
    // The tools are described to the agent only when the dialog picked them; left empty = not wanted.
    // Cursor only gets the files.
    const figmaTools =
      ENGINE_CAPS[input.agent].mcp &&
      (input.figmaWrite === true || attachments.some((f) => f.source === 'figma'))
        ? { write: input.figmaWrite === true }
        : null;
    // Cursor runs in its TUI, which needs a moment to draw before the first prompt.
    if (input.agent === 'cursor') await new Promise((r) => setTimeout(r, 2_500));
    progress('prompt');
    const firstPrompt = cardStartPrompt({
      title: card.title,
      url: card.url ?? null,
      branchName: branch,
      base: input.base,
      replaced: started.replaced,
      reused: !!started.reused,
      body: content ? content.card : null,
      fullCardPath,
      bodyError,
      parent: content?.parent ?? null,
      extraPrompt: input.extraPrompt ?? null,
      attachments,
      failedAttachments: failed,
      figma: figmaTools,
      stackedOn: input.stackedOn ?? null,
      figmaLabels: figma.map(figmaLinkOf),
      notionDocs: notionSaved?.session ?? [],
      notionTools: !!notionSaved && ENGINE_CAPS[input.agent].mcp,
      notionNts: !!notionSaved && this.d.notionNts?.() === true,
      skipped: skippedTools({
        figma: !!figmaTools || attachments.some((f) => f.source === 'figma'),
      }),
    });
    await this.d.sessions.prompt(s.id, input.grill ? withGrill(firstPrompt) : firstPrompt, [], {
      figmaRead: true,
    });
    const status = await markStarted();
    progress('done');
    return { ...done, sessionId: s.id, status };
  }
}

/** The tools the user left empty in the dialog. */
function skippedTools(used: { figma: boolean }): SkippedTool[] {
  return used.figma ? [] : ['Figma'];
}

/** What the session registry keeps of a start's Figma node. */
const figmaLinkOf = (t: FigmaTarget): FigmaLink => ({ url: t.url, label: t.label, auto: t.auto });

const PREVIEW_CHARS = 1_500;
const FIGMA_NODES_MAX = 6;

/** A Figma node handed to an agent at start, with its `@figma:` label. */
export interface FigmaTarget {
  fileKey: string;
  nodeId: string;
  url: string;
  /** Where it came from, for the prompt (`from the dialog`, an AC key…). */
  where: string | null;
  label: string;
  auto: boolean;
}

/** The figma.com link of one node (`12:34` -> `node-id=12-34`). */
const figmaNodeUrl = (fileKey: string, nodeId: string): string =>
  `https://www.figma.com/design/${fileKey}/?node-id=${nodeId.replace(':', '-')}`;

/** The dialog's links: the labelled list, or the old newline-separated text (numbered labels). */
export function dialogFigma(input: {
  figmaLinks?: readonly FigmaLink[] | undefined;
  figmaUrl?: string | undefined;
}): FigmaLink[] {
  return input.figmaLinks?.length ? [...input.figmaLinks] : figmaLinksFromText(input.figmaUrl);
}

function unknownFigmaLabels(unknown: readonly string[], known: readonly string[]): ActionError {
  return new ActionError(
    422,
    'figma_label_unknown',
    `No Figma link is labelled ${unknown.map((l) => `@figma:${l}`).join(', ')}. Labels: ${
      known.map((l) => `@figma:${l}`).join(', ') || 'none'
    }.`,
  );
}

export function deckRoute(s: DeckSource): string {
  const e = encodeURIComponent;
  if (s.kind === 'mr') return `/review/mr/${e(`${s.repoId}!${s.iid}`)}/deck`;
  if (s.kind === 'compare')
    return `/review/compare/${e(s.repoId)}/deck?from=${e(s.from)}&to=${e(s.to)}`;
  return `/review/local/${e(s.workspaceId)}/deck?mode=${s.mode}${s.base ? `&base=${e(s.base)}` : ''}`;
}

/** iids of GitLab MR links in `text` that point at the same project as `mrWebUrl` (other projects get no diff). */
function sameRepoMrLinks(text: string, mrWebUrl: string | null): number[] {
  const base = mrWebUrl ? /^(https?:\/\/.+?\/-\/merge_requests\/)\d+/.exec(mrWebUrl)?.[1] : null;
  if (!base) return [];
  const out: number[] = [];
  for (const url of extractLinks(text)) {
    if (url.startsWith(base)) {
      const n = Number(/^(\d+)/.exec(url.slice(base.length))?.[1]);
      if (n) out.push(n);
    }
  }
  return out;
}
