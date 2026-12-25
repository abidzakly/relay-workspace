import { flutterAnalyze } from './workflowOps';
import { git } from './workspaceFs';

/**
 * The analyzer gate of a restack. A clean rebase can still break Dart code: the parent renamed or moved a file that
 * the child's commits import. Before Relay pushes a restacked branch, `dart analyze` runs on the result in the restack
 * worktree. Only errors the restack introduced count: when the result has errors, the parent's new head is analyzed
 * too, and errors it already has are left out. A fresh worktree lacks gitignored generated files (`*.g.dart`, firebase
 * options), which break the parent the same way, so those never block a push.
 */

export interface RestackAnalysis {
  ok: boolean;
  /** Analyzer errors the restack introduced (at most 40), or why the analyzer could not run. */
  errors: string[];
  at: number;
}

const MAX_ERRORS = 40;

/** `error - <path>:<line>:<col> - <message> - <code>` without the line and column, so a moved line still matches. */
const keyOf = (line: string) => line.replace(/:\d+:\d+ - /, ' - ');

/**
 * Analyzes `head` in the worktree `wt`. It is checked out with `--force` (the caller makes sure nothing uncommitted is
 * there) and left on `head`, clean: `pub get` may rewrite `pubspec.lock`. Null when the repository is not a Flutter
 * project: there is nothing to check.
 */
export async function gateRestack(
  wt: string,
  onto: string,
  head: string,
): Promise<RestackAnalysis | null> {
  const checkout = (sha: string) => git(wt, ['checkout', '--force', '--detach', '--quiet', sha]);
  await checkout(head);
  try {
    return await analyze(wt, onto, head, checkout);
  } finally {
    await checkout(head).catch(() => undefined);
  }
}

async function analyze(
  wt: string,
  onto: string,
  head: string,
  checkout: (sha: string) => Promise<string>,
): Promise<RestackAnalysis | null> {
  const result = await flutterAnalyze(wt);
  if (!result) return null;
  const at = Date.now();
  if (result.ok && result.errors.length === 0) return { ok: true, errors: [], at };
  if (result.errors.length === 0) {
    // pub get or the analyzer itself failed: say what it printed.
    const failed = result.steps.find((s) => !s.ok);
    return {
      ok: false,
      errors: [`${failed?.name ?? 'dart analyze'} failed`, ...(failed?.tail.split('\n') ?? [])]
        .filter(Boolean)
        .slice(0, MAX_ERRORS),
      at,
    };
  }
  await checkout(onto);
  const base = await flutterAnalyze(wt);
  await checkout(head);
  const known = new Set((base?.errors ?? []).map(keyOf));
  const added = result.errors.filter((e) => !known.has(keyOf(e)));
  return { ok: added.length === 0, errors: added.slice(0, MAX_ERRORS), at };
}
