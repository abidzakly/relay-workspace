import { readdir, readFile } from 'node:fs/promises';
import { isAbsolute, normalize, posix, relative, resolve } from 'node:path';
import { and, eq, inArray } from 'drizzle-orm';
import {
  BUILD_DIAGNOSE_LIMITS,
  BUILD_CHAT_KEPT_TURNS,
  BUILD_FIX_LIMITS,
  diagnosisOfState,
  quickFixOfState,
  type BuildQuickFix,
  type Json,
  previewItemsOfState,
  previewMrsOfState,
  type BuildAction,
  type BuildActionKind,
  type BuildChatAnswer,
  type BuildChatTurn,
  type BuildDiagnoseOutput,
  type BuildDiagnosis,
  type Job,
  type RepoConfig,
} from '@relay/shared';
import type { ConfigStore } from '../config/store';
import type { AppDb } from '../db';
import { mrs } from '../db/schema';
import { ActionError } from './actionError';
import { planEdits } from './buildAiApply';
import type { AiService } from './ai/aiService';
import type { BuildQueue } from './buildQueue';

/**
 * "Analyze with AI" on a failed build. Relay picks what matters (the error, the important log lines, the code they
 * point at, the preview's MRs) and asks the `build-diagnose` template for one cause, the places, up to three steps and
 * suggested actions. The AI only names an action kind: this file checks every one against the job and fills in its
 * target, and adds the obvious ones the error code already implies.
 */

const LOG_MAX_CHARS = 12_000;
const LOG_CONTEXT_LINES = 3;
const LOG_TAIL_LINES = 15;
const CODE_FILES_MAX = 4;
const CODE_CONTEXT_LINES = 20;
const CODE_FILE_MAX_BYTES = 400_000;
const HISTORY_MAX_TURNS = 6;
const FIX_FILE_MAX_CHARS = 60_000;
const LISTING_MAX_ENTRIES = 80;

/** The diagnosis as plain text, for the follow-up chat, a fix and an agent's brief. */
export function diagnosisText(d: BuildDiagnosis): string {
  return [
    d.headline,
    d.cause,
    ...d.where.map((w) => `- ${w.path}${w.line ? `:${w.line}` : ''}: ${w.note}`),
    ...d.steps.map((s, i) => `${i + 1}. ${s}`),
  ].join('\n');
}

/** Log lines that carry the failure: Dart and Kotlin errors, Gradle's summary, pub, git and Relay's own notes. */
const IMPORTANT_RE =
  /(\berror\b|Error:|Exception|FAILURE:|What went wrong|BUILD FAILED|Could not|Unhandled|Because .* depends on|version solving failed|CONFLICT|Target of URI|isn't defined|undefined|not found|\[dashboard\]|^e: |Execution failed)/i;

/** `lib/foo/bar.dart:12:5` and the like, in the log or the error. */
const CODE_REF_RE =
  /((?:lib|test|integration_test|android|ios|packages|bin)\/[\w./-]+\.(?:dart|kt|kts|java|swift|gradle|ya?ml|xml|plist)):(\d+)/g;

export interface BuildDiagnoseDeps {
  builds: BuildQueue;
  ai: AiService;
  config: Pick<ConfigStore, 'getRepo'>;
  cache: AppDb;
}

interface Context {
  job: Job;
  repo: RepoConfig;
  vars: Record<string, string>;
}

/** Keeps the lines that matter, with a little context each, and always the last lines. Capped, newest kept. */
export function filterLog(lines: readonly string[]): string {
  const keep = new Set<number>();
  lines.forEach((line, i) => {
    if (!IMPORTANT_RE.test(line)) return;
    for (let k = i - LOG_CONTEXT_LINES; k <= i + LOG_CONTEXT_LINES; k++) {
      if (k >= 0 && k < lines.length) keep.add(k);
    }
  });
  for (let k = Math.max(0, lines.length - LOG_TAIL_LINES); k < lines.length; k++) keep.add(k);
  const out: string[] = [];
  let last = -2;
  for (const i of [...keep].sort((a, b) => a - b)) {
    if (i !== last + 1 && out.length > 0) out.push('…');
    out.push(lines[i] ?? '');
    last = i;
  }
  let text = out.join('\n');
  if (text.length > LOG_MAX_CHARS) text = `…\n${text.slice(text.length - LOG_MAX_CHARS)}`;
  return text;
}

/** The files and lines the error and the log point at, each once, the first ones first. */
export function codeRefs(text: string): { path: string; line: number }[] {
  const seen = new Map<string, number>();
  for (const m of text.matchAll(CODE_REF_RE)) {
    const path = m[1]!;
    if (!seen.has(path)) seen.set(path, Number(m[2]));
  }
  return [...seen].slice(0, CODE_FILES_MAX).map(([path, line]) => ({ path, line }));
}

/** The MR a QA preview's conflict names: `integration_conflict: !188 …`. */
export function conflictIid(error: string | null): number | null {
  const m = /^integration_(?:conflict|branch_missing): !(\d+)/.exec(error ?? '');
  return m ? Number(m[1]) : null;
}

/** Inside the clone only: a path from the log is data, never a way out. */
function insideClone(root: string, path: string): string | null {
  if (isAbsolute(path) || path.includes('\0')) return null;
  const full = resolve(root, normalize(path));
  const rel = relative(root, full);
  return rel.startsWith('..') || isAbsolute(rel) ? null : full;
}

export class BuildDiagnoseService {
  constructor(private readonly d: BuildDiagnoseDeps) {}

  /**
   * The job's diagnosis. Kept on the job (`state.aiDiagnosis`) so a reload shows the same answer, even after the clone
   * moved on; `fresh` asks the AI again, replaces it and clears the follow-up chat.
   */
  async diagnose(jobId: string, opts: { fresh?: boolean } = {}): Promise<BuildDiagnosis> {
    if (!opts.fresh) {
      const kept = diagnosisOfState(this.failedJob(jobId).state);
      if (kept) return kept;
    }
    const d = await this.ask(jobId, opts);
    const { cached: _cached, ...keep } = d;
    this.d.builds.mergeState(jobId, { aiDiagnosis: keep as unknown as Json, aiChat: [] });
    return d;
  }

  private async ask(jobId: string, opts: { fresh?: boolean }): Promise<BuildDiagnosis> {
    const ctx = await this.context(jobId);
    const { output, cached, generatedBy } = await this.d.ai.run('build-diagnose', ctx.vars, {
      ...(opts.fresh ? { fresh: true } : {}),
    });
    return {
      jobId,
      category: output.category,
      headline: output.headline.trim(),
      cause: output.cause.trim(),
      where: output.where.slice(0, BUILD_DIAGNOSE_LIMITS.where).map((w) => ({
        path: w.path,
        line: w.line > 0 ? w.line : null,
        note: w.note,
      })),
      steps: output.steps.slice(0, BUILD_DIAGNOSE_LIMITS.steps),
      actions: this.resolveActions(ctx.job, ctx.repo, output),
      confidence: output.confidence,
      generatedBy,
      cached,
    };
  }

  async chat(
    jobId: string,
    question: string,
    history: readonly BuildChatTurn[],
    diagnosis: string,
  ): Promise<BuildChatAnswer> {
    const ctx = await this.context(jobId);
    const { output, generatedBy } = await this.d.ai.run('build-diagnose-chat', {
      ...ctx.vars,
      question,
      history: history
        .slice(-HISTORY_MAX_TURNS)
        .map((t) => `${t.role === 'user' ? 'Developer' : 'You'}: ${t.text}`)
        .join('\n\n'),
      diagnosis,
    });
    const answer = output.answer.trim();
    // Kept on the job: the panel shows the same conversation after a reload.
    const turns: BuildChatTurn[] = [
      ...history,
      { role: 'user' as const, text: question },
      { role: 'assistant' as const, text: answer.slice(0, 8000) },
    ].slice(-BUILD_CHAT_KEPT_TURNS);
    this.d.builds.mergeState(jobId, { aiChat: turns as unknown as Json });
    return { answer, generatedBy };
  }

  /**
   * "Fix on <base>": the proposal kept on the job (`state.aiQuickFix`), or a new one when there is none or `fresh`.
   * Kept until the user proposes again or discards it.
   */
  async quickFix(jobId: string, opts: { fresh?: boolean } = {}): Promise<BuildQuickFix> {
    if (!opts.fresh) {
      const kept = quickFixOfState(this.failedJob(jobId).state);
      if (kept) return kept;
    }
    const known = await this.diagnose(jobId).catch(() => null);
    const fix = await this.fixEdits(jobId, known);
    this.d.builds.mergeState(jobId, { aiQuickFix: fix as unknown as Json });
    return fix;
  }

  /** "Discard": the proposal is no longer kept. */
  discardQuickFix(jobId: string): void {
    this.failedJob(jobId);
    this.d.builds.mergeState(jobId, { aiQuickFix: null });
  }

  /** The failed build job, or a 404 / 409 the route passes on. */
  failedJob(jobId: string): Job {
    const job = this.d.builds.job(jobId);
    if (!job) throw new ActionError(404, 'job_not_found', 'Unknown build');
    if (job.status !== 'failed') {
      throw new ActionError(409, 'not_failed', 'Only a failed build can be analyzed');
    }
    return job;
  }

  /** The brief an agent session gets for "Fix in Cockpit": the error, the log lines, and the diagnosis when known. */
  async agentBrief(jobId: string, diagnosis: string | null): Promise<string> {
    const ctx = await this.context(jobId);
    const parts = [
      `A Relay build of ${ctx.repo.name} failed. Fix the code so the build passes. Keep the change as small as possible.`,
      `Build: ${ctx.vars.build}`,
      `Error: ${ctx.vars.error}`,
    ];
    if (diagnosis) parts.push(`Diagnosis:\n${diagnosis}`);
    parts.push(`Important log lines:\n\`\`\`\n${ctx.vars.log}\n\`\`\``);
    return parts.join('\n\n');
  }

  private async context(jobId: string): Promise<Context> {
    const job = this.failedJob(jobId);
    const repo = this.d.config.getRepo(job.repoId);
    if (!repo) throw new ActionError(404, 'repo_not_found', 'Unknown repo');
    const { lines } = this.d.builds.storedLog(jobId);
    const log = filterLog(lines);
    const ref = typeof job.state.ref === 'string' ? job.state.ref : null;
    const build = [
      `repo: ${repo.name} (${repo.id})`,
      `mode: ${job.mode}${job.flavor ? `, flavor ${job.flavor}` : ''}`,
      `branch: ${ref ?? repo.baseBranch}${ref ? '' : ' (base)'}`,
      previewItemsOfState(job.state).length > 0
        ? 'kind: QA preview (open MRs and branches merged locally, nothing pushed)'
        : null,
      job.parentJobId ? 'kind: the build step of a release' : null,
      job.dryRun ? 'dry run' : null,
    ]
      .filter(Boolean)
      .join('\n');
    // Every merged item, in order: plain branches too, so the AI sees what else went into the preview.
    const mrList = previewItemsOfState(job.state)
      .map((m, i) =>
        m.iid === null
          ? `${i + 1}. branch ${m.branch} (no MR)`
          : `${i + 1}. !${m.iid} ${m.title} (branch ${m.branch})`,
      )
      .join('\n');
    return {
      job,
      repo,
      vars: {
        build,
        error: job.error ?? '(none)',
        log: log || '(the build wrote no log)',
        code: await this.code(job.repoId, `${job.error ?? ''}\n${log}`),
        mrs: mrList || '(not a QA preview)',
      },
    };
  }

  /** ±20 lines around each place the log names, from the clone as the build left it. */
  private async code(repoId: string, text: string): Promise<string> {
    const root = this.d.builds.clonePath(repoId);
    const parts: string[] = [];
    for (const { path, line } of codeRefs(text)) {
      const full = insideClone(root, path);
      if (!full) continue;
      const body = await readFile(full, 'utf8').catch(() => null);
      if (body === null || body.length > CODE_FILE_MAX_BYTES) continue;
      const all = body.split('\n');
      const from = Math.max(1, line - CODE_CONTEXT_LINES);
      const to = Math.min(all.length, line + CODE_CONTEXT_LINES);
      const snippet = all
        .slice(from - 1, to)
        .map((l, i) => `${String(from + i).padStart(5)}${from + i === line ? ' >' : '  '} ${l}`)
        .join('\n');
      parts.push(`${path} (lines ${from}-${to}):\n${snippet}`);
    }
    return parts.join('\n\n') || '(none)';
  }

  /**
   * A small code fix for the failure, as search/replace edits checked against the clone. `size: large` or no edits:
   * nothing to preview, the caller offers a Cockpit session instead.
   */
  async fixEdits(jobId: string, diagnosis: BuildDiagnosis | null): Promise<BuildQuickFix> {
    const ctx = await this.context(jobId);
    const root = this.d.builds.clonePath(ctx.job.repoId);
    const { lines } = this.d.builds.storedLog(jobId);
    const paths = [
      ...new Set([
        ...(diagnosis?.where.map((w) => w.path) ?? []),
        ...codeRefs(`${ctx.job.error ?? ''}\n${lines.join('\n')}`).map((r) => r.path),
        // `package:app/widgets/x.dart` in an import error is `lib/widgets/x.dart` in the repo.
        ...[...lines.join('\n').matchAll(/package:\w+\/([\w./-]+\.dart)/g)].map(
          (m) => `lib/${m[1]}`,
        ),
      ]),
    ].slice(0, BUILD_FIX_LIMITS.files);
    const files: string[] = [];
    for (const path of paths) {
      const full = insideClone(root, path);
      const body = full ? await readFile(full, 'utf8').catch(() => null) : null;
      files.push(
        body === null
          ? `=== ${path} ===\n(does not exist in the clone)`
          : body.length > FIX_FILE_MAX_CHARS
            ? `=== ${path} ===\n(too large to include)`
            : `=== ${path} ===\n${body}`,
      );
    }
    const { output, generatedBy } = await this.d.ai.run('build-fix-edits', {
      ...ctx.vars,
      diagnosis: diagnosis ? diagnosisText(diagnosis) : '(none)',
      files: [
        files.join('\n\n') || '(no file could be read)',
        await this.listing(root, paths),
      ].join('\n\n'),
    });
    const usable = output.size === 'small' && output.edits.length > 0;
    return {
      summary: output.summary.trim(),
      size: usable ? 'small' : 'large',
      edits: usable ? output.edits : [],
      files: usable ? await planEdits(root, output.edits) : [],
      generatedBy,
    };
  }

  /**
   * What sits next to the files the error names, and the top of `lib/`: a moved or renamed file shows up here, so a
   * fix can point an import at its new place instead of guessing.
   */
  private async listing(root: string, paths: readonly string[]): Promise<string> {
    const dirs = [...new Set(['lib', ...paths.map((p) => posix.dirname(p))])].slice(0, 6);
    const parts: string[] = [];
    for (const dir of dirs) {
      const full = dir === '.' ? null : insideClone(root, dir);
      if (!full) continue;
      const entries = await readdir(full, { withFileTypes: true }).catch(() => null);
      if (!entries) continue;
      const names = entries
        .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
        .sort()
        .slice(0, LISTING_MAX_ENTRIES);
      parts.push(`${dir}/: ${names.join(', ')}`);
    }
    return parts.length > 0 ? `=== Folder listing ===\n${parts.join('\n')}` : '';
  }

  /** One open MR of the repo, or null. */
  openMr(repoId: string, iid: number): { iid: number; title: string; branch: string } | null {
    const mr = this.openMrs(repoId, [iid]).get(iid);
    return mr ? { iid, ...mr } : null;
  }

  /** Open MRs of the repo by iid, for the actions' targets. */
  private openMrs(repoId: string, iids: number[]): Map<number, { title: string; branch: string }> {
    if (iids.length === 0) return new Map();
    const rows = this.d.cache.db
      .select({ iid: mrs.iid, title: mrs.title, branch: mrs.sourceBranch })
      .from(mrs)
      .where(
        and(
          eq(mrs.repoId, repoId),
          inArray(mrs.iid, iids),
          inArray(mrs.state, ['opened', 'locked']),
        ),
      )
      .all();
    return new Map(rows.map((r) => [r.iid, { title: r.title, branch: r.branch }] as const));
  }

  /** The AI's suggestions, checked and filled in, plus the ones the error code implies. Best first, at most four. */
  resolveActions(job: Job, repo: RepoConfig, out: BuildDiagnoseOutput): BuildAction[] {
    const preview = previewMrsOfState(job.state);
    const merged = previewItemsOfState(job.state).length;
    const isPreview = merged > 0;
    const fromRelease = job.parentJobId !== null;
    const error = job.error ?? '';
    const named = conflictIid(error);
    const wanted: { kind: BuildActionKind; iid: number | null; why: string }[] = [];

    // What the error code already says comes first: it is certain.
    if (error.startsWith('flavor_choice_required')) {
      wanted.push({ kind: 'choose_flavor', iid: null, why: '' });
    }
    if (isPreview && error.startsWith('integration_conflict')) {
      wanted.push({ kind: 'ai_retry', iid: null, why: '' });
    }
    for (const a of out.actions) {
      wanted.push({ kind: a.kind, iid: a.mrIid > 0 ? a.mrIid : null, why: a.why.trim() });
    }
    if (named !== null && isPreview) {
      wanted.push({ kind: 'rebuild_without_mr', iid: named, why: '' });
      wanted.push({ kind: 'open_mr', iid: named, why: '' });
    }
    if (/^timeout:|Interrupted by a server restart/.test(error)) {
      wanted.push({ kind: 'retry', iid: null, why: '' });
    }

    const mrs = this.openMrs(
      job.repoId,
      [...new Set(wanted.flatMap((w) => (w.iid ? [w.iid] : [])))].filter(
        (iid) => !preview.some((m) => m.iid === iid),
      ),
    );
    const mrOf = (iid: number | null) => {
      if (iid === null) return null;
      const p = preview.find((m) => m.iid === iid);
      if (p) return { iid, title: p.title, branch: p.branch };
      const o = mrs.get(iid);
      return o ? { iid, ...o } : null;
    };

    const result: BuildAction[] = [];
    const seen = new Set<string>();
    for (const w of wanted) {
      const mr = mrOf(w.iid);
      let ok: boolean;
      switch (w.kind) {
        case 'fix_on_base':
          ok = !isPreview || out.category !== 'conflict';
          break;
        case 'fix_in_mr':
          ok = mr !== null && mr.branch !== '' && mr.branch !== repo.baseBranch;
          break;
        case 'rebuild_without_mr':
          ok = isPreview && mr !== null && preview.some((m) => m.iid === mr.iid) && merged > 1;
          break;
        case 'open_mr':
          ok = mr !== null;
          break;
        case 'retry':
          ok = !fromRelease;
          break;
        case 'choose_flavor':
          ok = error.startsWith('flavor_choice_required');
          break;
        case 'upload_signing':
          ok = out.category === 'signing';
          break;
        case 'open_settings':
          ok = out.category === 'config' || out.category === 'signing';
          break;
        case 'ai_retry':
          ok =
            isPreview &&
            !fromRelease &&
            (out.category === 'conflict' || out.category === 'compile');
          break;
      }
      const key = `${w.kind}:${mr?.iid ?? ''}`;
      if (!ok || seen.has(key)) continue;
      seen.add(key);
      const kept = ['fix_in_mr', 'rebuild_without_mr', 'open_mr'].includes(w.kind) ? mr : null;
      result.push({ kind: w.kind, mr: kept, why: w.why.slice(0, 240), primary: false });
      if (result.length >= BUILD_DIAGNOSE_LIMITS.actions) break;
    }
    if (result[0]) result[0].primary = true;
    return result;
  }
}
