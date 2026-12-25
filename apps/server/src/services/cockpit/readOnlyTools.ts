import { relative } from 'node:path';
import { RELAY_MCP_NAME, RELAY_TOOLS } from '@relay/shared';

/**
 * Chat mode (`ask`) is read-only: the agent may read, search, look things up and run commands that only look, and a
 * change it tries is refused (`refused` event, then "Allow everything" in the composer). This decides which tool calls
 * only look. When in doubt it says no: a refused look costs one click, an allowed change cannot be taken back.
 */

/** Claude tools that never change anything, plus bookkeeping and questions to the user. */
const READ_TOOLS = new Set([
  'Read',
  'Grep',
  'Glob',
  'LS',
  'NotebookRead',
  'WebFetch',
  'WebSearch',
  'ToolSearch',
  'TodoWrite',
  'TaskCreate',
  'TaskUpdate',
  'TaskList',
  'TaskGet',
  'AskUserQuestion',
  // A subagent's own tool calls come back through the same check.
  'Task',
  'Agent',
]);

/** MCP tools whose name says they only read: `get_x`, `list_x`, `search_x`… (Figma bridge, meetings, Notion). */
const MCP_READ = /^(?:get|list|read|search|find|fetch|query|describe|view|show|brief|trace)_/;

/** Programs that only print, whatever their arguments (unless a write flag below says otherwise). */
const READ_PROGRAMS = new Set([
  'cd',
  'ls',
  'cat',
  'head',
  'tail',
  'wc',
  'grep',
  'egrep',
  'fgrep',
  'rg',
  'ag',
  'ack',
  'pwd',
  'echo',
  'printf',
  'which',
  'type',
  'file',
  'stat',
  'du',
  'df',
  'tree',
  'sort',
  'uniq',
  'cut',
  'tr',
  'diff',
  'jq',
  'realpath',
  'readlink',
  'basename',
  'dirname',
  'date',
  'uname',
  'whoami',
  'id',
  'nl',
  'column',
  'less',
  'more',
  'true',
  'false',
  'test',
  '[',
  'awk',
  'sed',
  'find',
  'fd',
  'git',
  'gh',
  'node',
  'npm',
  'pnpm',
  'yarn',
  'dart',
  'flutter',
  'python',
  'python3',
]);

/** Git subcommands that only read. `branch`, `tag`, `remote` and `config` are checked for write flags below. */
const GIT_READ = new Set([
  'log',
  'status',
  'diff',
  'show',
  'blame',
  'rev-parse',
  'rev-list',
  'ls-files',
  'ls-tree',
  'describe',
  'shortlog',
  'grep',
  'reflog',
  'cat-file',
  'merge-base',
  'name-rev',
  'branch',
  'tag',
  'remote',
  'config',
  'help',
  'version',
]);

const GH_READ = new Set(['view', 'list', 'diff', 'status', 'checks']);

/** Splits a shell line on `&&`, `||`, `;`, `|`, `&` and newlines outside quotes. Null: it substitutes a command. */
function segmentsOf(command: string): string[] | null {
  const out: string[] = [];
  let cur = '';
  let quote: string | null = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (quote) {
      if (ch === '\\' && quote === '"') {
        cur += ch + (command[++i] ?? '');
        continue;
      }
      // `$(…)` and backticks run inside double quotes too.
      if (quote === '"' && (ch === '`' || (ch === '$' && command[i + 1] === '('))) return null;
      if (ch === quote) quote = null;
      cur += ch;
      continue;
    }
    if (
      ch === '`' ||
      (ch === '$' && command[i + 1] === '(') ||
      (ch === '<' && command[i + 1] === '(')
    )
      return null;
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '\\') {
      cur += ch + (command[++i] ?? '');
      continue;
    }
    if (ch === ';' || ch === '\n' || ch === '|' || ch === '&') {
      // `2>&1`, `>&2` and `&>` are redirects, not separators.
      if (ch === '&' && (command[i - 1] === '>' || command[i + 1] === '>')) {
        cur += ch;
        continue;
      }
      if ((ch === '&' || ch === '|') && (command[i + 1] === '&' || command[i + 1] === '|')) i++;
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** Words of a segment, quotes taken off (good enough to read flags and subcommands). */
function wordsOf(segment: string): string[] {
  const words: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
  for (let m = re.exec(segment); m; m = re.exec(segment)) words.push(m[1] ?? m[2] ?? m[3] ?? '');
  return words;
}

/** A redirect that writes a file (`> x`, `>> x`, `&> x`). `>/dev/null`, `2>&1` and friends are fine. */
function writesFile(segment: string): boolean {
  // Quoted text is not a redirect: a `>` in a grep pattern stays.
  const bare = segment.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""');
  for (let i = bare.indexOf('>'); i >= 0; i = bare.indexOf('>', i + 1)) {
    let j = i + 1;
    if (bare[j] === '>') j++;
    while (bare[j] === ' ') j++;
    if (bare[j] === '&') {
      i = j;
      continue;
    }
    const target = /^[^\s;&|]*/.exec(bare.slice(j))![0];
    if (!['/dev/null', '/dev/stderr', '/dev/stdout'].includes(target)) return true;
    i = j;
  }
  return false;
}

function segmentReadOnly(segment: string): boolean {
  if (writesFile(segment)) return false;
  const words = wordsOf(segment);
  let i = 0;
  // `VAR=x cmd`, `env cmd`, `time cmd`: look at the command itself.
  while (
    i < words.length &&
    (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]!) ||
      ['env', 'time', 'nice', 'command'].includes(words[i]!))
  )
    i++;
  const raw = words[i] ?? '';
  const program = raw.slice(raw.lastIndexOf('/') + 1);
  const args = words.slice(i + 1);
  if (!program) return true;
  if (!READ_PROGRAMS.has(program)) return false;
  const has = (...flags: string[]) =>
    args.some((a) => flags.some((f) => a === f || a.startsWith(`${f}=`)));
  switch (program) {
    case 'sed':
      return !args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'));
    case 'awk':
      return !args.some((a) => /system\s*\(|>\s*"|print\s*>|\|\s*"/.test(a));
    case 'find':
    case 'fd':
      return !has(
        '-exec',
        '-execdir',
        '-ok',
        '-okdir',
        '-delete',
        '-fprint',
        '-fprintf',
        '-fls',
        '-x',
        '--exec',
        '-X',
        '--exec-batch',
      );
    case 'sort':
      return !has('-o', '--output');
    case 'git': {
      const sub = args.find((a) => !a.startsWith('-')) ?? '';
      if (args[0] === '--version' || args[0] === '--help') return true;
      if (!GIT_READ.has(sub)) return false;
      const rest = args.slice(args.indexOf(sub) + 1);
      const flag = (...f: string[]) =>
        rest.some((a) => f.includes(a) || f.some((x) => a.startsWith(`${x}=`)));
      if (sub === 'branch') {
        // A name alone creates a branch; listing flags make the names patterns.
        if (
          flag(
            '-d',
            '-D',
            '-m',
            '-M',
            '-c',
            '-C',
            '-f',
            '-u',
            '--delete',
            '--move',
            '--copy',
            '--force',
            '--set-upstream-to',
            '--unset-upstream',
            '--edit-description',
          )
        )
          return false;
        return (
          rest.every((a) => a.startsWith('-')) ||
          flag('-l', '--list', '--contains', '--merged', '--no-merged', '--points-at')
        );
      }
      if (sub === 'tag')
        return (
          rest.length === 0 || flag('-l', '--list', '--contains', '--points-at', '--sort', '-n')
        );
      if (sub === 'remote')
        return (
          rest.length === 0 ||
          (rest.length === 1 && rest[0] === '-v') ||
          rest[0] === 'show' ||
          rest[0] === 'get-url'
        );
      if (sub === 'config') return flag('--get', '--get-all', '--get-regexp', '--list', '-l');
      if (sub === 'diff' || sub === 'log' || sub === 'show') return !flag('--output');
      if (sub === 'reflog')
        return rest.length === 0 || rest[0] === 'show' || rest[0]!.startsWith('-');
      return true;
    }
    case 'gh': {
      // `gh pr view 3`, `gh run list`, `gh api repos/x` (GET only).
      if (args[0] === 'api')
        return !args.some(
          (a) => /^(?:-X|--method|-f|-F|--field|--raw-field|--input)$/.test(a) || /^-X\w/.test(a),
        );
      return args.length >= 2 && GH_READ.has(args[1]!);
    }
    case 'node':
    case 'python':
    case 'python3':
    case 'dart':
    case 'flutter':
      return args.length === 1 && (args[0] === '--version' || args[0] === '-v' || args[0] === '-V');
    case 'npm':
    case 'pnpm':
    case 'yarn':
      return ['ls', 'list', 'view', 'info', 'why', 'outdated', '--version', '-v'].includes(
        args[0] ?? '',
      );
    default:
      return true;
  }
}

/** True when a shell command only looks: every part of the line reads, and none writes a file. Exported for tests. */
export function isReadOnlyCommand(command: string): boolean {
  const segments = segmentsOf(command);
  return segments !== null && segments.every(segmentReadOnly);
}

/** True when a Claude tool call only looks. MCP tools go by their name; Bash by its command. */
export function isReadOnlyTool(name: string, input: Record<string, unknown>): boolean {
  if (READ_TOOLS.has(name)) return true;
  if (name === 'Bash') return typeof input.command === 'string' && isReadOnlyCommand(input.command);
  // Relay's own tools for the voice assistant: its lookups read, and its two actions (boot an emulator, run a branch)
  // are meant to be free, so Chat mode lets all of them through.
  if (name.startsWith(`mcp__${RELAY_MCP_NAME}__`))
    return (RELAY_TOOLS as readonly string[]).includes(
      name.slice(`mcp__${RELAY_MCP_NAME}__`.length),
    );
  if (name.startsWith('mcp__')) return MCP_READ.test(name.slice(name.lastIndexOf('__') + 2));
  return false;
}

/** Told to an agent whose change Chat mode refused. */
export const REFUSED_MESSAGE =
  'Chat mode is read-only, so this change was not made. Do not try another way to make it. Tell the user what you ' +
  'would change and why; they can switch to "Allow everything" to let you do it.';

/**
 * What a refused call would have changed, for the `refused` event: the command, else the file (relative to the
 * session's folder), else `fallback`. The browser puts it in a sentence by the tool ("tried to run …", "to edit …").
 */
export function refusedTarget(
  input: Record<string, unknown>,
  cwd: string,
  fallback: string,
): string {
  const command = typeof input.command === 'string' ? input.command.trim() : '';
  if (command) return command.length > 120 ? `${command.slice(0, 119)}…` : command;
  const path = [input.file_path, input.notebook_path, input.path].find(
    (v): v is string => typeof v === 'string' && v.length > 0,
  );
  if (path) return path.startsWith(`${cwd}/`) ? relative(cwd, path) : path;
  return fallback;
}
