import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { ConfigStore } from '../../config/store';
import { ActionError } from '../actionError';
import type { SquashOptions, SquashResult, WsCommit } from '../cockpit/branchOps';
import {
  parseFigmaUrl,
  renameFigmaMention,
  type FigmaLink,
  type WsStatusView,
} from '@relay/shared';
import type { CockpitHost } from '../cockpit/host';
import { testFixPrompt, type FixFinding } from '../cockpit/threadPrompt';
import type { WorkspaceService } from '../cockpit/workspaces';
import type { TestBenchService } from './testBench';

/**
 * The Test Bench's links to the cockpit: send findings to an agent in the repo's workspace,
 * read the workspace's history for fix trailers, and squash the branch to one commit when the MR is created.
 */

export interface TestBenchFlowDeps {
  bench: TestBenchService;
  config: ConfigStore;
  host: Pick<CockpitHost, 'wsLog' | 'wsSquashForMr' | 'wsStatus' | 'wsSaveAttachment'>;
  /** `<data dir>/testbench`: AI evidence screenshots, copied into the workspace for the fixing agent. */
  evidenceDir?: string;
  workspaces: Pick<WorkspaceService, 'forRepo' | 'ref'> &
    Partial<Pick<WorkspaceService, 'worktreesOf'>>;
  /** Checks the branch out in the repo's workspace (the deck's `prepareDeckBranch`); null = no workspace. */
  prepareBranch: (
    repoId: string,
    branch: string,
    base: string,
  ) => Promise<{ workspaceId: string } | null>;
  sendToAgent: (
    workspaceId: string,
    prompt: string | ((sessionId: string) => string),
    opts: { returnTo?: string; sessionId?: string | undefined },
  ) => Promise<{ sessionId: string }>;
  /** Throws unless the Figma bridge is up with every file open: findings' Figma nodes are read only through it. */
  figmaReady?: (fileKeys: readonly string[]) => Promise<void>;
  /** Gives a session labelled Figma nodes; returns each given label mapped to the one the session uses. */
  addFigma?: (sessionId: string, links: readonly FigmaLink[]) => Map<string, string>;
  hasOpenMr: (repoId: string, branch: string) => boolean;
  /** Open MRs stacked on a branch (`!12 (branch)`), named in the fix prompt so the agent leaves them alone. */
  stackedChildren?: (repoId: string, branch: string) => string[];
  /** Called after a screenshot was saved for the agent (storage cleanup bookkeeping). */
  onAttachment?: (a: { group: string; workspaceId: string; findingId: string }) => void;
}

export class TestBenchFlow {
  constructor(private readonly d: TestBenchFlowDeps) {}

  private base(repoId: string): string {
    return this.d.config.getRepo(repoId)?.baseBranch ?? 'main';
  }

  /** The workspace that has `branch` checked out (the repo workspace or one of its worktrees), or null. */
  private async workspaceOn(
    repoId: string,
    branch: string,
  ): Promise<{ id: string; status: WsStatusView } | null> {
    const repoWs = this.d.workspaces.forRepo(repoId);
    if (!repoWs) return null;
    const ids = [repoWs, ...(this.d.workspaces.worktreesOf?.(repoWs) ?? []).map((w) => w.id)];
    for (const id of ids) {
      const status = await this.d.host.wsStatus(this.d.workspaces.ref(id)).catch(() => null);
      if (status?.branch === branch) return { id, status };
    }
    return null;
  }

  /**
   * The workspace that has `branch` checked out, with its uncommitted changes and the branch's newest own commit
   * (what an amend would change). Null = no workspace has the branch, or the host cannot be reached.
   */
  async workingTree(
    repoId: string,
    branch: string,
  ): Promise<{
    workspaceId: string;
    dirty: { path: string; code: string }[];
    lastCommit: { sha: string; subject: string } | null;
  } | null> {
    const on = await this.workspaceOn(repoId, branch);
    if (!on) return null;
    const { id, status: st } = on;
    const ref = this.d.workspaces.ref(id);
    const log = await this.d.host.wsLog(ref, `origin/${this.base(repoId)}`).catch(() => []);
    const last = log[0];
    return {
      workspaceId: id,
      dirty: st.dirty.map((d) => ({ path: d.path, code: d.code })),
      lastCommit: last ? { sha: last.sha, subject: last.subject } : null,
    };
  }

  async localCommits(repoId: string, branch: string): Promise<WsCommit[] | null> {
    const on = await this.workspaceOn(repoId, branch);
    if (!on) return null;
    return this.d.host.wsLog(this.d.workspaces.ref(on.id), `origin/${this.base(repoId)}`);
  }

  /** Sends the open findings (or the given ones) to an agent; they move to "fixing". */
  async fixWithAi(
    repoId: string,
    branch: string,
    findingIds?: string[],
    /** Send them to this session (the Cockpit chat they were logged from) when it runs on the branch's workspace. */
    sessionId?: string,
  ): Promise<{ workspaceId: string; sessionId: string; findings: number; returnTo: string }> {
    const st = await this.d.bench.state(repoId, branch);
    if (!st.card) throw new ActionError(404, 'no_card', 'No Notion card has this Branch formula.');
    const pick = st.findings.filter((f) =>
      findingIds?.length ? findingIds.includes(f.id) : f.status === 'open',
    );
    if (!pick.length) throw new ActionError(409, 'nothing_to_fix', 'No open findings to fix.');
    const ws = await this.d.prepareBranch(repoId, branch, this.base(repoId));
    if (!ws) {
      throw new ActionError(409, 'no_workspace', 'Add a cockpit workspace for this repo first.');
    }
    const ac = new Map((st.body?.ac ?? []).map((a) => [a.key, a.text]));
    // The agent runs on the Mac and cannot read the dashboard's disk: hand it the screenshots as attachments.
    const shots = new Map<string, string>();
    const ref = this.d.workspaces.ref(ws.workspaceId);
    for (const f of pick) {
      if (
        !f.screenshotPath ||
        !this.d.evidenceDir ||
        !/^[0-9a-f-]{36}\/\d{3}\.png$/.test(f.screenshotPath)
      )
        continue;
      try {
        const png = await readFile(join(this.d.evidenceDir, f.screenshotPath));
        const group = createHash('sha256').update(f.id).digest('hex').slice(0, 16);
        const saved = await this.d.host.wsSaveAttachment(
          ref,
          group,
          'screen.png',
          png.toString('base64'),
        );
        shots.set(f.id, saved.path);
        this.d.onAttachment?.({ group, workspaceId: ws.workspaceId, findingId: f.id });
      } catch {
        /* the finding text is still enough to start */
      }
    }
    // Images the tester attached: same group as the screenshot, so storage cleanup treats them alike.
    const images = new Map<string, string[]>();
    const marked = new Map<string, NonNullable<FixFinding['markedImages']>[number][]>();
    for (const f of pick) {
      const group = createHash('sha256').update(f.id).digest('hex').slice(0, 16);
      const copy = async (path: string): Promise<string> => {
        const data = await readFile(path);
        return (
          await this.d.host.wsSaveAttachment(ref, group, basename(path), data.toString('base64'))
        ).path;
      };
      for (const file of this.d.bench.findingImageFiles(f)) {
        try {
          const saved = await copy(file.path);
          images.set(f.id, [...(images.get(f.id) ?? []), saved]);
          if (!file.marked) continue;
          // Its marked copy goes along, and the legend names both: the marks are the tester's pointers.
          const savedMarked = await copy(file.marked.path);
          images.set(f.id, [...(images.get(f.id) ?? []), savedMarked]);
          marked.set(f.id, [
            ...(marked.get(f.id) ?? []),
            { image: saved, marked: savedMarked, marks: file.marked.marks, size: file.marked.size },
          ]);
        } catch {
          /* a missing image does not stop the fix */
        }
      }
      if (images.has(f.id) && !shots.has(f.id)) {
        this.d.onAttachment?.({ group, workspaceId: ws.workspaceId, findingId: f.id });
      }
    }
    // Figma is read through the bridge only: checked before a session is started or picked.
    const figmaKeys = pick.flatMap((f) =>
      f.figma.flatMap((l) => {
        const p = parseFigmaUrl(l.url);
        return p?.nodeId ? [p.fileKey] : [];
      }),
    );
    if (figmaKeys.length > 0) await this.d.figmaReady?.([...new Set(figmaKeys)]);
    const card = { title: st.card.title, url: st.card.url };
    const prompt = (sessionId: string): string =>
      testFixPrompt({
        card,
        branch,
        mrOpen: this.d.hasOpenMr(repoId, branch),
        stackedChildren: this.d.stackedChildren?.(repoId, branch) ?? [],
        findings: pick.map((f) => {
          // Each finding's labels join the session's; a label another node holds there gets a suffix.
          const renamed = this.d.addFigma?.(sessionId, f.figma) ?? new Map<string, string>();
          const re = (t: string): string =>
            [...renamed].reduce((acc, [from, to]) => renameFigmaMention(acc, from, to), t);
          return {
            id: f.id,
            title: re(f.title),
            severity: f.severity,
            acText: f.acKey ? (ac.get(f.acKey) ?? null) : null,
            description: re(f.description),
            steps: re(f.steps),
            expected: re(f.expected),
            actual: re(f.actual),
            screenshotPath: shots.get(f.id) ?? null,
            imagePaths: images.get(f.id) ?? [],
            markedImages: marked.get(f.id) ?? [],
            figmaLabels: f.figma.map((l) => renamed.get(l.label) ?? l.label),
          };
        }),
      });
    const returnTo = `/test-bench/${repoId}?branch=${encodeURIComponent(branch)}`;
    const sent = await this.d.sendToAgent(ws.workspaceId, prompt, { returnTo, sessionId });
    for (const f of pick) this.d.bench.setFindingStatus(f.id, 'fixing');
    return {
      workspaceId: ws.workspaceId,
      sessionId: sent.sessionId,
      findings: pick.length,
      returnTo,
    };
  }

  /**
   * "1 MR = 1 commit": squash the branch onto `parentBranch` (a stacked parent) or the repo base, push once with a
   * lease, and carry a `ready` test run to the new HEAD. Refused when an MR is already open. `restack` rebuilds the
   * branches built on this one on the squashed commit; their test runs are carried too.
   */
  async squashForMr(
    repoId: string,
    branch: string,
    parentBranch: string | null,
    opts: SquashOptions = {},
  ): Promise<SquashResult | null> {
    if (this.d.hasOpenMr(repoId, branch)) {
      throw new ActionError(
        409,
        'mr_exists',
        'An MR is open for this branch: add commits instead of squashing.',
      );
    }
    const on = await this.workspaceOn(repoId, branch);
    // No workspace has the branch: it was pushed from elsewhere, nothing to squash here.
    if (!on) return null;
    // The squash drops the `Test-Finding` trailers: land the fixes they name first, while the commits still have them.
    await this.d.bench.state(repoId, branch).catch(() => null);
    const r = await this.d.host.wsSquashForMr(
      this.d.workspaces.ref(on.id),
      branch,
      `origin/${parentBranch ?? this.base(repoId)}`,
      opts,
    );
    this.d.bench.carryRun(repoId, branch, r.oldHead, r.newHead);
    for (const c of r.restacked ?? [])
      this.d.bench.carryRun(repoId, c.branch, c.oldHead, c.newHead);
    return r;
  }
}
