import {
  laneBranches,
  suggestLaneVersion,
  type Lane,
  pickBranchName,
  type PickOp,
  type PickOpResult,
  type PickPrediction,
  type PickResolveRequest,
  type PickRun,
  type PickStep,
  type PromoteCandidate,
  type PromoteHead,
  type ShipRequest,
} from '@relay/shared';
import type { AuditWriter } from '../../audit/auditLog';
import type { ConfigStore } from '../../config/store';
import type { EventBus } from '../../sync/eventBus';
import type { Logger } from '../../util/logger';
import type { CockpitHost, WsRef } from '../cockpit/host';
import type { CockpitSessionService } from '../cockpit/sessionService';
import type { WorkspaceService } from '../cockpit/workspaces';
import { guardedWrite } from '../dryRun';
import {
  mapPromoteGitlabError,
  PromoteError,
  readVersion,
  type PromoteService,
} from './promoteService';

/** Pre-prod keeps the key it had before lanes, so a paused run survives the update. */
const runKey = (repoId: string, lane: Lane = 'preprod') =>
  lane === 'prod' ? `promoteRun.${repoId}.prod` : `promoteRun.${repoId}`;
const busyKey = (repoId: string, lane: Lane = 'preprod') => `${repoId}:${lane}`;
export const laneOf = (run: PickRun): Lane => run.lane ?? 'preprod';
const LOG_MAX = 300;
const LIVE: ReadonlySet<PickRun['status']> = new Set(['running', 'conflict', 'pushing']);
/** MRs whose files are read for the prediction (one GitLab call each). */
const PREDICT_MAX = 40;

async function pool<T, R>(items: readonly T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]!);
      }
    }),
  );
  return out;
}

export function noTargetMessage(lane: Lane): string {
  return lane === 'prod'
    ? 'Name the pre-production and production branches first.'
    : 'Name the pre-production branch first.';
}

export interface PickRunnerDeps {
  config: ConfigStore;
  audit: AuditWriter;
  log: Logger;
  promote: PromoteService;
  bus?: EventBus;
  /** What Promote starts on a merged branch. Absent: the ship buttons say they are unavailable. */
  ship?: {
    runPipeline(
      repoId: string,
      ref: string,
    ): Promise<{ dryRun: boolean; pipeline: { id: number; sha: string } | null }>;
    build?(input: {
      repoId: string;
      mode: 'staging' | 'prod';
      flavor: string | null;
      ref: string;
      expectSha: string;
    }): Promise<{ id: string }>;
  };
  /** Cockpit: the repo's workspace holds the pick worktree. Absent = Promote can preview, not pick. */
  cockpit?: { host: CockpitHost; workspaces: WorkspaceService; sessions: CockpitSessionService };
  now?: () => number;
}

/**
 * Promote's pick run, the team's `cherry-pick-to-preprod.sh` done in Relay:
 *   fetch -> worktree `cherry-pick/<ts>` from `origin/<target>` -> version bump -> `cherry-pick -x [-m 1]` each MR in
 *   order -> push -> MR into target.
 * A conflict pauses the run with the worktree as it stands; the page settles each file (take a side, edit, or ask the
 * agent in that worktree), then continues, skips the MR, or aborts. The click on Pick is the confirmation for the
 * whole run; push and MR go through `guardedWrite`, so dry-run rehearses the picks for real and sends nothing.
 * One run per repo, kept in `state.promoteRun.<repo>` so a paused conflict survives a restart.
 */
export class PickRunner {
  private readonly now: () => number;
  private readonly busy = new Set<string>();

  constructor(private readonly d: PickRunnerDeps) {
    this.now = d.now ?? Date.now;
  }

  // ───────────── state ─────────────

  current(repoId: string, lane: Lane = 'preprod'): PickRun | null {
    const run = this.d.config.getState<PickRun>(runKey(repoId, lane)) ?? null;
    if (!run) return null;
    // A run that was moving when Relay stopped did not finish: say so instead of showing it as running forever.
    if (
      (run.status === 'running' || run.status === 'pushing') &&
      !this.busy.has(busyKey(repoId, lane))
    ) {
      run.status = 'failed';
      run.error =
        'Relay stopped while this run was working. Abort it to clean up, then pick again.';
      this.save(run);
    }
    return run;
  }

  private save(run: PickRun): void {
    run.updatedAt = this.now();
    this.d.config.setState(runKey(run.repoId, laneOf(run)), run);
    this.d.bus?.emit({ type: 'promote.changed', repoId: run.repoId });
  }

  private say(run: PickRun, line: string): void {
    run.log.push({ at: this.now(), line });
    if (run.log.length > LOG_MAX) run.log.splice(0, run.log.length - LOG_MAX);
    this.save(run);
  }

  private cockpit() {
    const c = this.d.cockpit;
    if (!c)
      throw new PromoteError(
        409,
        'cockpit_off',
        'Cockpit is switched off: picks run in a Cockpit workspace.',
      );
    if (!c.host.wsPick) {
      throw new PromoteError(
        409,
        'host_too_old',
        'The Mac agent is older than this Relay. Restart it to update.',
      );
    }
    return c;
  }

  private parentRef(repoId: string): { id: string; ref: WsRef } {
    const c = this.cockpit();
    const id = c.workspaces.forRepo(repoId);
    if (!id) {
      throw new PromoteError(
        409,
        'no_workspace',
        'Add this repo as a Cockpit workspace first: the picks run in a worktree of it, on this Mac.',
      );
    }
    return { id, ref: c.workspaces.ref(id) };
  }

  private pickRef(run: PickRun): WsRef {
    if (!run.workspaceId)
      throw new PromoteError(409, 'no_worktree', 'This run has no worktree any more.');
    return this.cockpit().workspaces.ref(run.workspaceId);
  }

  private op(run: PickRun, op: PickOp): Promise<PickOpResult> {
    return this.cockpit().host.wsPick!(this.pickRef(run), op);
  }

  /** One moving run per lane; a lane with a paused or running run must be finished or aborted first. */
  private assertIdle(repoId: string, lane: Lane): void {
    const prev = this.current(repoId, lane);
    if (prev && LIVE.has(prev.status)) {
      throw new PromoteError(409, 'run_active', 'A promotion is already under way on this lane.');
    }
  }

  // ───────────── preview ─────────────

  /**
   * For the MRs about to be picked: the files each changes, which of them pre-prod also changed since the branches
   * parted (a conflict is likely there), and earlier MRs on source, not picked and not on target, touching the same
   * files (this pick may need them).
   */
  async predict(
    repoId: string,
    iids: readonly number[],
    lane: Lane = 'preprod',
  ): Promise<PickPrediction[]> {
    const chain = await this.d.promote.chain(repoId, false, lane);
    const target = chain.target?.name ?? null;
    if (!target) throw new PromoteError(409, 'no_target', noTargetMessage(lane));
    const api = this.d.promote.api(repoId);
    const picked = new Set(iids);
    const byIid = new Map(chain.candidates.map((c) => [c.iid, c]));
    const pickedCs = iids.map((i) => byIid.get(i)).filter((c): c is PromoteCandidate => !!c);
    const newestPicked = Math.max(0, ...pickedCs.map((c) => Date.parse(c.mergedAt ?? '') || 0));
    const others = chain.candidates
      .filter((c) => !picked.has(c.iid) && c.onTarget === null)
      .filter((c) => (Date.parse(c.mergedAt ?? '') || 0) <= newestPicked)
      .slice(0, Math.max(0, PREDICT_MAX - pickedCs.length));
    try {
      const base = await api.mergeBase(target, chain.source.name);
      const [targetPaths, files] = await Promise.all([
        base ? api.comparePaths(base, target) : Promise.resolve<string[]>([]),
        pool([...pickedCs, ...others], 6, async (c) => [c.iid, await api.mrPaths(c.iid)] as const),
      ]);
      const filesOf = new Map(files);
      const onTarget = new Set(targetPaths);
      return pickedCs.map((c) => {
        const mine = filesOf.get(c.iid) ?? [];
        const mineSet = new Set(mine);
        const mergedAt = Date.parse(c.mergedAt ?? '') || 0;
        const needs = others
          .filter((o) => (Date.parse(o.mergedAt ?? '') || 0) < mergedAt)
          .map((o) => ({ o, shared: (filesOf.get(o.iid) ?? []).filter((f) => mineSet.has(f)) }))
          .filter((x) => x.shared.length > 0)
          .map((x) => ({ iid: x.o.iid, label: x.o.label, files: x.shared }));
        return { iid: c.iid, files: mine, overlap: mine.filter((f) => onTarget.has(f)), needs };
      });
    } catch (e) {
      mapPromoteGitlabError(e);
    }
  }

  // ───────────── the run ─────────────

  async start(
    repoId: string,
    iids: readonly number[],
    mode: 'pick' | 'release' = 'pick',
    version?: string,
    lane: Lane = 'preprod',
  ): Promise<PickRun> {
    this.assertIdle(repoId, lane);
    const chain = await this.d.promote.chain(repoId, true, lane);
    const cfg = chain.config;
    const { source, target } = laneBranches(cfg, lane);
    if (!source || !target) throw new PromoteError(409, 'no_target', noTargetMessage(lane));
    const parent = this.parentRef(repoId);
    const byIid = new Map(chain.candidates.map((c) => [c.iid, c]));
    const steps: PickStep[] = [];
    if (cfg.versionFile && cfg.bump === 'patch') {
      steps.push({
        kind: 'bump',
        iid: null,
        label: cfg.versionFile,
        title: '',
        sha: null,
        state: 'pending',
        conflicts: [],
        newSha: null,
      });
    }
    for (const iid of iids) {
      const c = byIid.get(iid);
      if (!c) throw new PromoteError(422, 'unknown_mr', `!${iid} is not a merged MR of ${source}.`);
      if (!c.pickSha)
        throw new PromoteError(422, 'no_commit', `GitLab gave no merge commit for !${iid}.`);
      steps.push({
        kind: 'pick',
        iid,
        label: c.label,
        title: c.title,
        sha: c.pickSha,
        state: 'pending',
        conflicts: [],
        newSha: null,
      });
    }
    const at = this.now();
    const run: PickRun = {
      id: `${repoId}-${at}`,
      repoId,
      lane,
      mode,
      status: 'running',
      dryRun: this.d.config.isDryRun(),
      branch: pickBranchName(cfg.pickBranchPrefix, new Date(at)),
      target,
      source,
      workspaceId: null,
      versionFrom: chain.target?.version ?? null,
      versionTo: null,
      steps,
      mr: null,
      error: null,
      log: [],
      startedAt: at,
      updatedAt: at,
    };
    this.save(run);
    void this.drive(run, async () => {
      const c = this.cockpit();
      this.say(run, `git fetch origin`);
      const failed = await c.host.wsFetch(parent.ref);
      if (failed) throw new PromoteError(502, 'fetch_failed', failed.message);
      this.say(run, `git worktree add -b ${run.branch} … origin/${run.target}`);
      const { workspace } = await c.workspaces.addWorktree(
        parent.id,
        run.branch,
        `origin/${run.target}`,
      );
      run.workspaceId = workspace.id;
      this.save(run);
      await this.bump(run, cfg.versionFile, chain.source.version, version);
      await this.picks(run);
    });
    return run;
  }

  /**
   * The team's `create-release-mr.sh`: the version from the release source branch (preview) set on a `release/v<ver>`
   * branch cut from the merge branch, and an MR into pre-prod. Merging it there tags and deploys, as before.
   */
  async startRelease(repoId: string, requested?: string): Promise<PickRun> {
    this.assertIdle(repoId, 'preprod');
    const chain = await this.d.promote.chain(repoId, true);
    const cfg = chain.config;
    if (!cfg.targetBranch)
      throw new PromoteError(409, 'no_target', 'Name the pre-production branch first.');
    if (!cfg.versionFile)
      throw new PromoteError(409, 'no_version_file', 'Name the version file first.');
    // The release source (preview) may carry a staging version (`1.0.16-alpha-11+67`): pre-prod never does. It gets
    // the next release version after its own, build +1, unless the person typed one.
    const version =
      requested ??
      suggestLaneVersion({
        target: chain.target?.version,
        source: chain.versionSource?.version,
        lane: 'preprod',
      });
    if (!cfg.versionSourceBranch || !version) {
      throw new PromoteError(
        409,
        'no_release_version',
        'No version to release: set "Release version from".',
      );
    }
    const parent = this.parentRef(repoId);
    const at = this.now();
    const run: PickRun = {
      id: `${repoId}-${at}`,
      repoId,
      lane: 'preprod',
      mode: 'release',
      status: 'running',
      dryRun: this.d.config.isDryRun(),
      branch: `release/v${version}`,
      target: cfg.targetBranch,
      source: cfg.sourceBranch,
      workspaceId: null,
      versionFrom: chain.target?.version ?? null,
      versionTo: version,
      steps: [
        {
          kind: 'bump',
          iid: null,
          label: cfg.versionFile,
          title: '',
          sha: null,
          state: 'pending',
          conflicts: [],
          newSha: null,
        },
      ],
      mr: null,
      error: null,
      log: [],
      startedAt: at,
      updatedAt: at,
    };
    this.save(run);
    const versionSource = cfg.versionSourceBranch;
    const versionFile = cfg.versionFile;
    void this.drive(run, async () => {
      const c = this.cockpit();
      this.say(run, 'git fetch origin');
      const failed = await c.host.wsFetch(parent.ref);
      if (failed) throw new PromoteError(502, 'fetch_failed', failed.message);
      this.say(run, `git worktree add -b ${run.branch} … origin/${run.source}`);
      const { workspace } = await c.workspaces.addWorktree(
        parent.id,
        run.branch,
        `origin/${run.source}`,
      );
      run.workspaceId = workspace.id;
      this.save(run);
      const step = run.steps[0]!;
      step.state = 'running';
      step.title = `${run.versionFrom ?? '?'} → ${version}`;
      this.say(run, `set ${versionFile} to ${version} (from ${versionSource})`);
      const r = await this.op(run, {
        op: 'bump',
        file: versionFile,
        to: version,
        message: `bump version to v${version} (released from ${versionSource})`,
      });
      step.state = 'done';
      step.newSha = r.head ?? null;
      this.save(run);
      await this.finish(run);
    });
    return run;
  }

  /**
   * Pre-prod to prod as a whole, the merge strategy: a `promote/prod-<ts>` branch cut from pre-prod, the version updated
   * (pre-prod's as tested, build +1, unless typed), and an MR into prod. Merging it is the page's next button.
   */
  async startMerge(repoId: string, requested?: string): Promise<PickRun> {
    this.assertIdle(repoId, 'prod');
    const chain = await this.d.promote.chain(repoId, true, 'prod');
    const cfg = chain.config;
    const { source, target } = laneBranches(cfg, 'prod');
    if (!source || !target) throw new PromoteError(409, 'no_target', noTargetMessage('prod'));
    const version = cfg.versionFile
      ? (requested ??
        suggestLaneVersion({
          target: chain.target?.version,
          source: chain.source.version,
          lane: 'prod',
        }))
      : null;
    const parent = this.parentRef(repoId);
    const at = this.now();
    const run: PickRun = {
      id: `${repoId}-prod-${at}`,
      repoId,
      lane: 'prod',
      mode: 'merge',
      status: 'running',
      dryRun: this.d.config.isDryRun(),
      branch: pickBranchName('promote/prod-', new Date(at)),
      target,
      source,
      workspaceId: null,
      versionFrom: chain.target?.version ?? null,
      versionTo: version,
      steps:
        cfg.versionFile && version
          ? [
              {
                kind: 'bump',
                iid: null,
                label: cfg.versionFile,
                title: '',
                sha: null,
                state: 'pending',
                conflicts: [],
                newSha: null,
              },
            ]
          : [],
      mr: null,
      error: null,
      log: [],
      startedAt: at,
      updatedAt: at,
    };
    this.save(run);
    const versionFile = cfg.versionFile;
    void this.drive(run, async () => {
      const c = this.cockpit();
      this.say(run, 'git fetch origin');
      const failed = await c.host.wsFetch(parent.ref);
      if (failed) throw new PromoteError(502, 'fetch_failed', failed.message);
      this.say(run, `git worktree add -b ${run.branch} … origin/${run.source}`);
      const { workspace } = await c.workspaces.addWorktree(
        parent.id,
        run.branch,
        `origin/${run.source}`,
      );
      run.workspaceId = workspace.id;
      this.save(run);
      const step = run.steps[0];
      if (step && versionFile && version) {
        const sourceVersion = chain.source.version;
        if (sourceVersion === version) {
          step.state = 'skipped';
          this.say(run, `${versionFile} on ${run.source} is already ${version}`);
        } else {
          step.state = 'running';
          step.title = `${sourceVersion ?? '?'} → ${version}`;
          this.say(run, `set ${versionFile} to ${version}`);
          const r = await this.op(run, {
            op: 'bump',
            file: versionFile,
            to: version,
            message: `chore: bump version to v${version} for ${run.target}`,
          });
          step.state = 'done';
          step.newSha = r.head ?? null;
        }
        this.save(run);
      }
      await this.finish(run);
    });
    return run;
  }

  /**
   * Merges the run's MR (the person's click). GitLab's own rules decide (approvals, pipelines, protected branches); a
   * refusal comes back as the error. Then waits until GitLab reports it merged, so the head read next includes it.
   */
  async mergeMr(repoId: string, lane: Lane): Promise<PickRun> {
    const run = this.current(repoId, lane);
    if (!run || run.status !== 'done' || !run.mr) {
      throw new PromoteError(409, 'no_mr', 'There is no open promotion MR to merge.');
    }
    if (run.merged) return run;
    const api = this.d.promote.api(repoId);
    const iid = run.mr.iid;
    const mr = await api.getMr(iid).catch(mapPromoteGitlabError);
    if (mr.state === 'merged') {
      run.merged = { sha: mr.mergeSha, at: this.now() };
      this.say(run, `MR !${iid} is already merged`);
      return run;
    }
    if (mr.state !== 'opened') {
      throw new PromoteError(409, 'mr_not_open', `MR !${iid} is ${mr.state}.`);
    }
    if (mr.draft) throw new PromoteError(409, 'mr_draft', `MR !${iid} is a draft.`);
    if (mr.hasConflicts) {
      throw new PromoteError(409, 'mr_conflicts', `MR !${iid} has conflicts with ${run.target}.`);
    }
    const deps = { dryRun: this.d.config, audit: this.d.audit, log: this.d.log };
    this.say(run, `merge MR !${iid} into ${run.target}`);
    const out = await guardedWrite(deps, {
      actor: 'user',
      action: 'promote.merge',
      targetType: 'repo',
      targetId: run.repoId,
      confirmed: true,
      after: { iid, target: run.target },
      run: () => this.d.promote.mergeApi(repoId).merge(iid, null).catch(mapPromoteGitlabError),
      simulated: { fields: null, mergeCommitSha: null },
    });
    if (out.dryRun) {
      this.say(run, 'dry-run: merge simulated, nothing sent');
      return run;
    }
    let sha = out.result?.mergeCommitSha ?? null;
    // GitLab may answer before the merge has finished: wait for it, so a pipeline or build starts from it.
    for (let i = 0; i < 20; i++) {
      const again = await api.getMr(iid).catch(() => null);
      if (again?.state === 'merged') {
        sha = again.mergeSha ?? sha;
        break;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    run.merged = { sha, at: this.now() };
    this.say(run, `MR !${iid} merged${sha ? ` as ${sha.slice(0, 8)}` : ''}`);
    this.d.promote.forget(repoId);
    return run;
  }

  /** The target branch's newest commit, and whether the merged promotion is in it. */
  async head(repoId: string, lane: Lane): Promise<PromoteHead> {
    const run = this.current(repoId, lane);
    const chain = run ? null : await this.d.promote.chain(repoId, false, lane);
    const branch = run?.target ?? chain?.target?.name ?? null;
    if (!branch) throw new PromoteError(409, 'no_target', noTargetMessage(lane));
    const api = this.d.promote.api(repoId);
    const head = await api.branchHead(branch).catch(mapPromoteGitlabError);
    if (!head) throw new PromoteError(404, 'branch_missing', `${branch} does not exist.`);
    const mergeSha = run?.merged?.sha ?? null;
    let containsMerge = mergeSha === null;
    if (mergeSha) {
      const base = await api.mergeBase(head.sha, mergeSha).catch(() => null);
      containsMerge = base !== null && base.startsWith(mergeSha.slice(0, 7));
    }
    return { branch, sha: head.sha, title: head.title, containsMerge };
  }

  /**
   * Starts a pipeline (web) or a build (mobile) on the target branch's newest commit, read right now. A pipeline that
   * GitLab placed on another commit (the branch moved in between) is reported, not hidden.
   */
  async shipIt(repoId: string, lane: Lane, req: ShipRequest): Promise<PickRun | null> {
    const ship = this.d.ship;
    if (!ship) throw new PromoteError(409, 'ship_off', 'Pipelines and builds are not available.');
    const head = await this.head(repoId, lane);
    if (!head.containsMerge) {
      throw new PromoteError(
        409,
        'merge_not_on_branch',
        `${head.branch} does not have the merged promotion yet. Read again in a moment.`,
      );
    }
    const run = this.current(repoId, lane);
    let entry: NonNullable<PickRun['ship']>[number];
    if (req.kind === 'pipeline') {
      const out = await ship.runPipeline(repoId, head.branch);
      if (!out.pipeline) {
        if (run) this.say(run, `dry-run: pipeline on ${head.branch} simulated`);
        return run;
      }
      entry = {
        kind: 'pipeline',
        id: out.pipeline.id,
        sha: out.pipeline.sha,
        onHead: out.pipeline.sha === head.sha,
        at: this.now(),
      };
    } else {
      if (!ship.build) {
        throw new PromoteError(409, 'builds_off', 'Builds are not available on this Relay.');
      }
      const job = await ship.build({
        repoId,
        mode: lane === 'prod' ? 'prod' : 'staging',
        flavor: req.flavor ?? null,
        ref: head.branch,
        expectSha: head.sha,
      });
      entry = { kind: 'build', id: job.id, sha: head.sha, onHead: true, at: this.now() };
    }
    if (run) {
      run.ship = [...(run.ship ?? []), entry];
      this.say(
        run,
        `${entry.kind === 'pipeline' ? `pipeline #${entry.id}` : 'build'} started on ${head.branch} @ ${entry.sha.slice(0, 8)}`,
      );
    }
    return run;
  }

  /** Runs `work` as the repo's one moving task; any error fails the run with its message. */
  private async drive(run: PickRun, work: () => Promise<void>): Promise<void> {
    this.busy.add(busyKey(run.repoId, laneOf(run)));
    try {
      await work();
    } catch (e) {
      run.status = 'failed';
      run.error = (e as Error).message.slice(0, 500);
      const step = run.steps.find((s) => s.state === 'running');
      if (step) step.state = 'failed';
      this.say(run, `failed: ${run.error}`);
      this.d.log.warn({ repo: run.repoId, err: (e as Error).name }, 'promote pick run failed');
    } finally {
      this.busy.delete(busyKey(run.repoId, laneOf(run)));
    }
  }

  private async bump(
    run: PickRun,
    file: PickRun['steps'][number]['label'] | null,
    sourceVersion: string | null,
    requested?: string,
  ): Promise<void> {
    const step = run.steps.find((s) => s.kind === 'bump');
    if (!step || !file) return;
    const versionFile = file as 'package.json' | 'pubspec.yaml';
    const text = await this.d.promote
      .api(run.repoId)
      .rawFile(versionFile, run.target)
      .catch(mapPromoteGitlabError);
    const from = readVersion(versionFile, text);
    const to =
      requested ?? suggestLaneVersion({ target: from, source: sourceVersion, lane: laneOf(run) });
    if (!from || !to) {
      step.state = 'skipped';
      this.say(run, `no version to bump in ${versionFile} on ${run.target}`);
      return;
    }
    if (to === from) {
      step.state = 'skipped';
      this.say(run, `${versionFile} on ${run.target} is already ${to}`);
      return;
    }
    run.versionFrom = from;
    run.versionTo = to;
    step.state = 'running';
    step.title = `${from} → ${to}`;
    this.say(run, `bump ${versionFile} ${from} -> ${to}`);
    const r = await this.op(run, {
      op: 'bump',
      file: versionFile,
      to,
      message: `chore: bump version ${from} -> ${to}`,
    });
    step.state = 'done';
    step.newSha = r.head ?? null;
    this.save(run);
  }

  /** Picks every pending MR in order; stops at a conflict. When none is left, pushes and opens the MR. */
  private async picks(run: PickRun): Promise<void> {
    for (const step of run.steps) {
      if (step.kind !== 'pick' || step.state !== 'pending') continue;
      step.state = 'running';
      run.status = 'running';
      this.save(run);
      const parents = (await this.op(run, { op: 'parents', sha: step.sha! })).parents ?? 1;
      const mainline = parents > 1;
      this.say(
        run,
        `git cherry-pick -x${mainline ? ' -m 1' : ''} ${step.sha!.slice(0, 12)}  (${step.label})`,
      );
      const r = await this.op(run, { op: 'pick', sha: step.sha!, mainline });
      if (r.state === 'conflict') {
        step.state = 'conflict';
        step.conflicts = r.conflicts ?? [];
        run.status = 'conflict';
        this.say(run, `conflict in ${step.conflicts.length} file(s) on ${step.label}`);
        return;
      }
      step.state = r.state === 'empty' ? 'empty' : 'done';
      step.newSha = r.head ?? null;
      this.say(
        run,
        r.state === 'empty'
          ? `${step.label}: already there, nothing to apply`
          : `${step.label}: picked`,
      );
    }
    await this.finish(run);
  }

  private async finish(run: PickRun): Promise<void> {
    const picked = run.steps.filter((s) => s.kind === 'pick' && s.state === 'done');
    if (picked.length === 0 && run.mode === 'pick') {
      throw new PromoteError(
        409,
        'nothing_picked',
        'Every MR was skipped or is already there: nothing to open.',
      );
    }
    run.status = 'pushing';
    this.save(run);
    const cfg = (await this.d.promote.config(run.repoId)).config;
    const deps = { dryRun: this.d.config, audit: this.d.audit, log: this.d.log };

    this.say(run, `git push -u origin ${run.branch}`);
    await guardedWrite(deps, {
      actor: 'user',
      action: 'promote.push',
      targetType: 'branch',
      targetId: `${run.repoId}:${run.branch}`,
      confirmed: true,
      after: { branch: run.branch, picks: picked.map((s) => s.label) },
      run: () => this.op(run, { op: 'push', branch: run.branch }),
      simulated: { state: 'pushed' },
    });

    const api = this.d.promote.api(run.repoId);
    const version = run.versionTo ? ` v${run.versionTo}` : '';
    const title =
      run.mode === 'merge'
        ? `Promote ${run.source} to ${run.target}${version}`
        : run.mode === 'release'
          ? `Release${version}`
          : `Cherry-pick: ${picked.length} MR${picked.length === 1 ? '' : 's'} to ${run.target}${version}`;
    const lines = [
      run.mode === 'merge'
        ? `Everything on \`${run.source}\` promoted to \`${run.target}\`, opened from Relay.`
        : run.mode === 'release'
          ? `Release${version} to \`${run.target}\`, opened from Relay.`
          : `Cherry-picked to \`${run.target}\` from \`${run.source}\`, opened from Relay.`,
      ...(run.mode === 'release'
        ? ['', `Version v${run.versionTo} taken from the release source branch.`]
        : []),
      '',
      ...(run.versionFrom && run.versionTo
        ? [`**Version Bump:** ${run.versionFrom} -> ${run.versionTo}`]
        : []),
      `**Commits:** ${picked.length}`,
      `**Source:** ${run.source}`,
      `**Target:** ${run.target}`,
      '',
      // The team script's line format, so later runs (and the script) recognise what is already in pre-prod.
      ...picked.map((s) => `- ${s.label} (${s.sha!.slice(0, 8)}) !${s.iid} ${s.title}`),
      ...run.steps
        .filter((s) => s.kind === 'pick' && (s.state === 'skipped' || s.state === 'empty'))
        .map(
          (s) =>
            `\n_Not included: ${s.label} (${s.state === 'empty' ? 'already there' : 'skipped'})._`,
        ),
    ];
    this.say(run, `open MR ${run.branch} -> ${run.target}`);
    const mr = await guardedWrite(deps, {
      actor: 'user',
      action: 'promote.mr',
      targetType: 'repo',
      targetId: run.repoId,
      confirmed: true,
      after: { source: run.branch, target: run.target, title },
      afterResult: (m: { iid: number; url: string | null }) => ({ iid: m.iid, url: m.url, title }),
      run: async () => {
        const me = this.d.config.getGlobal().gitlab.myUsername;
        const [reviewer, assignee] = await Promise.all([
          cfg.reviewer ? api.findUserId(cfg.reviewer) : Promise.resolve(null),
          me ? api.findUserId(me) : Promise.resolve(null),
        ]);
        return api
          .createMr({
            sourceBranch: run.branch,
            targetBranch: run.target,
            title,
            description: lines.join('\n'),
            reviewerIds: reviewer !== null ? [reviewer] : [],
            assigneeId: assignee,
          })
          .catch(mapPromoteGitlabError);
      },
    });
    run.mr = mr.dryRun ? null : (mr.result ?? null);
    run.status = 'done';
    this.say(
      run,
      mr.dryRun ? 'dry-run: push and MR simulated, nothing sent' : `MR !${run.mr?.iid} opened`,
    );
    await this.cleanup(run, true);
    this.d.promote.forget(run.repoId);
  }

  /** Removes the worktree, and the local branch (its commits are on origin once pushed; a rehearsal leaves nothing). */
  private async cleanup(run: PickRun, deleteBranch: boolean): Promise<void> {
    const c = this.d.cockpit;
    if (!c || !run.workspaceId) return;
    try {
      await c.workspaces.removeWorktree(run.workspaceId);
    } catch (e) {
      this.d.log.warn({ err: (e as Error).name }, 'pick worktree removal failed');
    }
    run.workspaceId = null;
    if (deleteBranch) {
      const parent = c.workspaces.forRepo(run.repoId);
      if (parent) {
        await c.host
          .wsDeleteBranch(c.workspaces.ref(parent), run.branch, true)
          .catch(() => undefined);
      }
    }
    this.save(run);
  }

  // ───────────── a paused run ─────────────

  async resolve(
    repoId: string,
    req: PickResolveRequest,
    lane: Lane = 'preprod',
  ): Promise<{ run: PickRun; sessionId?: string; workspaceId?: string }> {
    const run = this.current(repoId, lane);
    if (!run) throw new PromoteError(404, 'no_run', 'No pick run for this repo.');
    if (this.busy.has(busyKey(repoId, lane)))
      throw new PromoteError(409, 'run_busy', 'The run is working; wait a moment.');
    const step = run.steps.find((s) => s.state === 'conflict');

    if (req.action === 'abort') {
      if (run.workspaceId) await this.op(run, { op: 'abort' }).catch(() => undefined);
      run.status = 'aborted';
      this.say(run, 'aborted: worktree and local branch removed');
      await this.cleanup(run, true);
      return { run };
    }
    if (run.status !== 'conflict' || !step) {
      throw new PromoteError(409, 'not_paused', 'This run is not waiting on a conflict.');
    }
    if (req.action === 'take') {
      const r = await this.op(run, { op: 'take', file: req.file, side: req.side });
      step.conflicts = r.conflicts ?? [];
      this.say(
        run,
        `${req.file}: ${req.side === 'edited' ? 'marked as resolved' : `took ${req.side === 'ours' ? run.target : step.label}`}`,
      );
      return { run };
    }
    if (req.action === 'agent') {
      const c = this.cockpit();
      const prompt = [
        `A cherry-pick onto \`${run.branch}\` (from \`${run.target}\`) stopped on a conflict while applying ${step.label} (!${step.iid}: ${step.title}).`,
        `Conflicted files: ${step.conflicts.join(', ')}.`,
        `Resolve each file so it keeps what ${run.target} has and adds what ${step.label} changes. Remove every conflict marker, then \`git add\` the files.`,
        'Do not run `git cherry-pick --continue`, do not commit and do not push: Relay continues the pick once you are done.',
      ].join('\n');
      const { sessionId } = await c.sessions.sendToAgent(run.workspaceId!, prompt);
      this.say(run, `asked the agent to resolve ${step.label}`);
      return { run, sessionId, workspaceId: run.workspaceId! };
    }

    void this.drive(run, async () => {
      if (req.action === 'skip') {
        await this.op(run, { op: 'skip' });
        step.state = 'skipped';
        step.conflicts = [];
        this.say(run, `${step.label}: skipped`);
      } else {
        const r = await this.op(run, { op: 'continue' });
        if (r.state === 'conflict') {
          step.conflicts = r.conflicts ?? [];
          this.say(run, `still ${step.conflicts.length} file(s) to settle`);
          return;
        }
        step.state = r.state === 'empty' ? 'empty' : 'done';
        step.conflicts = [];
        step.newSha = r.head ?? null;
        this.say(run, `${step.label}: picked after the conflict`);
      }
      run.status = 'running';
      this.save(run);
      await this.picks(run);
    });
    return { run };
  }

  async show(repoId: string, file: string, lane: Lane = 'preprod'): Promise<PickOpResult> {
    const run = this.current(repoId, lane);
    if (!run || run.status !== 'conflict')
      throw new PromoteError(409, 'not_paused', 'No conflict to show.');
    return this.op(run, { op: 'show', file });
  }

  /** Forgets a finished, failed or aborted run (the page then shows the bay again). */
  async dismiss(repoId: string, lane: Lane = 'preprod'): Promise<null> {
    const run = this.current(repoId, lane);
    if (run && LIVE.has(run.status))
      throw new PromoteError(409, 'run_active', 'Abort the run first.');
    if (run?.workspaceId) await this.cleanup(run, true);
    this.d.config.setState(runKey(repoId, lane), null);
    this.d.bus?.emit({ type: 'promote.changed', repoId });
    return null;
  }
}
