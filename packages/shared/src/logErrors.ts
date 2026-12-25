import { z } from 'zod';
// Types only: `ai.ts` imports this file, and a value import of `testBench` would load it in a cycle.
import type { FindingSeverity } from './testBench';

/** `FINDING_SEVERITIES`, repeated so this file needs no value from `testBench`. Checked both ways below. */
const SEVERITIES = ['blocker', 'major', 'minor', 'cosmetic'] as const;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _sameSeverities: Same<(typeof SEVERITIES)[number], FindingSeverity> = true;
void _sameSeverities;

/** The `test-log-finding` answer: a Test Bench finding drafted from errors an app logged while it ran. */
export const LogFindingDraftSchema = z.object({
  title: z.string(),
  severity: z.enum(SEVERITIES),
  description: z.string(),
  steps: z.string(),
  expected: z.string(),
  actual: z.string(),
});
export type LogFindingDraft = z.infer<typeof LogFindingDraftSchema>;

/**
 * Errors in a run's log (`flutter run`, a web dev server): which lines are errors, grouped into blocks (an error line
 * with its stack, a Flutter "EXCEPTION CAUGHT" box), and whether the run itself failed. The app log's AI help and the
 * server's fix prompt read the log with the same rules.
 */

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07|\r/g;
export const stripAnsi = (s: string): string => s.replace(ANSI, '');

/** `E/tag( 123): message` (Android logcat as `flutter run` prints it). */
const LOGCAT = /^([VDIWEF])\/([^(:]+?)\s*(?:\(\s*\d+\))?:\s?(.*)$/;

/** The text after a logcat prefix (or the whole line), and the logcat level if it had one. */
function parts(line: string): { level: string | null; tag: string | null; msg: string } {
  const m = LOGCAT.exec(line);
  return m
    ? { level: m[1]!, tag: m[2]!.trim(), msg: m[3]! }
    : { level: null, tag: null, msg: line };
}

/** Lines that mean the run itself failed: the build, the launch, or the connection to the app. */
const FAILED_RE: readonly RegExp[] = [
  /FAILURE: Build failed/,
  /\bBUILD FAILED\b/,
  /Gradle task \S+ failed/,
  /Could not build the application/,
  /Error launching application/,
  /Error running application/,
  /The Dart compiler exited unexpectedly/,
  /Lost connection to device/,
  /Error: ADB exited/,
  /\bELIFECYCLE\b/,
  /\bERR_PNPM_\w+/,
  /Command failed with exit code \d+/,
];

/** Error lines by their content (lines without a logcat level). */
const ERROR_RE: readonly RegExp[] = [
  ...FAILED_RE,
  /^\S+\.dart:\d+:\d+: Error:/,
  /^(Unhandled )?Exception\b/,
  /Unhandled Exception:/,
  /^Another exception was thrown:/,
  /^\[ERROR[:\]]/,
  /^Error:/,
  /^[A-Z]\w*(Error|Exception): /,
  /^npm ERR!/,
  /\berror TS\d+:/,
  /\[vite\] Internal server error/,
  /^\s*✘ \[ERROR\]/,
  /^\S+:\d+:\d+: error:/,
  /^error:/i,
];

/**
 * An error line: logcat `E/` and `F/` by their level only (an `I/` line that merely says "error" is not one), other
 * lines by their content. Exported for tests.
 */
export function isErrorLine(line: string): boolean {
  const { level, msg } = parts(stripAnsi(line));
  if (level) return level === 'E' || level === 'F';
  return msg.trim() !== '' && ERROR_RE.some((re) => re.test(msg.trim()));
}

/** A line that means the run failed, or null. */
export function failureOf(line: string): boolean {
  const { msg } = parts(stripAnsi(line));
  return FAILED_RE.some((re) => re.test(msg));
}

/** A line that carries on the block above it: a stack frame or an indented continuation. */
const CONTINUES = /^(#\d+\s|\s+at\s|\s+\.\.\.|\s{2,}\S|Caused by:|\.\.\. \d+ more)/;

export interface LogErrorBlock {
  text: string;
  /** How many times the same block appeared. */
  count: number;
}

const MAX_BLOCKS = 200;
const MAX_BLOCK_LINES = 80;

/**
 * Reads a log in chunks as it streams. Keeps the error blocks (deduplicated) and the first failure line. Feed the
 * whole log to `scanLog` when it is all there.
 */
export class LogErrorScanner {
  private partial = '';
  private cur: { lines: string[]; tag: string | null; box: boolean } | null = null;
  private readonly byKey = new Map<string, LogErrorBlock>();
  /** The first line that said the run failed. */
  failure: string | null = null;

  /** Feeds output; returns true when the blocks or the failure changed. */
  feed(chunk: string): boolean {
    const text = this.partial + stripAnsi(chunk);
    const lines = text.split('\n');
    this.partial = lines.pop() ?? '';
    let changed = false;
    for (const l of lines) changed = this.line(l) || changed;
    return changed;
  }

  /** The end of the log: the last line without a newline counts too. */
  end(): boolean {
    const l = this.partial;
    this.partial = '';
    const changed = l ? this.line(l) : false;
    return this.close() || changed;
  }

  /** The blocks so far, oldest first, with the one still being read. */
  get blocks(): LogErrorBlock[] {
    const out = [...this.byKey.values()];
    if (this.cur) out.push({ text: this.cur.lines.join('\n'), count: 1 });
    return out;
  }

  private line(raw: string): boolean {
    const line = raw.replace(/\s+$/, '');
    const { level, tag, msg } = parts(line);
    let changed = false;
    if (!this.failure && failureOf(line)) {
      this.failure = line.trim();
      changed = true;
    }
    // A Flutter error box: everything from its top border to its bottom one.
    if (this.cur?.box) {
      this.push(line);
      if (/^═{5,}\s*$/.test(msg.trim())) this.close();
      return true;
    }
    if (msg.includes('══╡')) {
      this.close();
      this.cur = { lines: [line], tag, box: true };
      return true;
    }
    const err = isErrorLine(line);
    if (this.cur) {
      // The same logcat tag right below, or a stack frame: one block.
      const sameTag = err && level !== null && tag === this.cur.tag;
      if (sameTag || (!level && CONTINUES.test(msg)) || (level && CONTINUES.test(msg) && err)) {
        this.push(line);
        return true;
      }
      changed = this.close() || changed;
    }
    if (err) {
      this.cur = { lines: [line], tag, box: false };
      return true;
    }
    return changed;
  }

  private push(line: string): void {
    if (this.cur && this.cur.lines.length < MAX_BLOCK_LINES) this.cur.lines.push(line);
  }

  private close(): boolean {
    const c = this.cur;
    this.cur = null;
    if (!c) return false;
    const text = c.lines.join('\n');
    // Process ids change between runs; the same error is the same block.
    const key = text.replace(/\(\s*\d+\)/g, '');
    const had = this.byKey.get(key);
    if (had) {
      had.count += 1;
      // Newest last.
      this.byKey.delete(key);
      this.byKey.set(key, had);
    } else {
      this.byKey.set(key, { text, count: 1 });
      if (this.byKey.size > MAX_BLOCKS) this.byKey.delete(this.byKey.keys().next().value!);
    }
    return true;
  }
}

/** A whole log at once. */
export function scanLog(log: string): { blocks: LogErrorBlock[]; failure: string | null } {
  const s = new LogErrorScanner();
  s.feed(log);
  s.end();
  return { blocks: s.blocks, failure: s.failure };
}

/**
 * Whether a run failed: a failure line, or the process ended on its own with an error code. `stoppedByUser`: the
 * user pressed Stop (or Close), so its end is not a failure.
 */
export function runFailed(opts: {
  failure: string | null;
  exited: boolean;
  exitCode: number | null;
  stoppedByUser: boolean;
}): boolean {
  if (opts.stoppedByUser) return false;
  if (opts.failure) return true;
  return opts.exited && opts.exitCode !== null && opts.exitCode !== 0;
}
