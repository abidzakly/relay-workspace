/**
 * Exit codes that do not mean a command failed. `rg`, `grep` and friends exit 1 when nothing matched: an agent searching
 * for something that is not there is an answer, not an error, so its row should not turn red. Only the last command of
 * a chain decides the exit code, so only that one is checked. Exit 2 (a search error) and anything else still fail.
 */

const SEARCH_PROGRAMS = new Set(['rg', 'grep', 'egrep', 'fgrep', 'ag', 'ack']);
const PREFIXES = new Set(['sudo', 'command', 'env', 'nice', 'time', 'xargs']);

/** The last command of a shell line, split on `&&`, `||`, `;`, `|` and newlines outside quotes. */
function lastSegment(command: string): string {
  const segments: string[] = [];
  let cur = '';
  let quote: string | null = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (quote) {
      if (ch === '\\' && quote === '"') {
        cur += ch + (command[++i] ?? '');
        continue;
      }
      if (ch === quote) quote = null;
      cur += ch;
      continue;
    }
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
      // `&&`, `||` and `|&` are one separator; a lone `&` backgrounds and also ends the command.
      if ((ch === '&' || ch === '|') && (command[i + 1] === '&' || command[i + 1] === '|')) i++;
      segments.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  segments.push(cur);
  return (
    segments
      .map((s) => s.trim())
      .filter(Boolean)
      .pop() ?? ''
  );
}

/** The program a segment runs and its first argument, past `VAR=x` assignments and wrappers like `sudo`. */
function programOf(segment: string): { program: string; next: string } {
  const words = segment
    .replace(/^[({\s]+/, '')
    .split(/\s+/)
    .filter(Boolean);
  let i = 0;
  while (i < words.length) {
    const w = words[i]!;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) || PREFIXES.has(w)) i++;
    else break;
  }
  const program = (words[i] ?? '').replace(/^['"]|['"]$/g, '');
  return { program: program.slice(program.lastIndexOf('/') + 1), next: words[i + 1] ?? '' };
}

/** True when a non-zero exit means "no match" rather than a failure: exit 1 of a chain that ends in a search. */
export function isBenignExit(command: string | null | undefined, exitCode: number): boolean {
  if (exitCode !== 1 || !command) return false;
  const { program, next } = programOf(lastSegment(command));
  if (SEARCH_PROGRAMS.has(program)) return true;
  return program === 'git' && next === 'grep';
}
