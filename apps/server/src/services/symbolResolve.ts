import { declLine, declRegex, type SymbolCandidate } from '@relay/shared';

/**
 * "Go to definition" for the code viewer, READ-ONLY. Given the file being read and a clicked class name (or import
 * string), find the file that declares it at the head ref. No index, no clone: the file's own imports, file names on
 * the repo tree, then GitLab code search as the last resort.
 */

/** The GET-only slice of `GitlabService` this needs (tests pass a fake). */
export interface SymbolReader {
  readRawFile(path: string, ref: string): Promise<string>;
  listTree(ref: string, maxPages: number): Promise<{ paths: string[]; truncated: boolean }>;
  searchBlobs(
    search: string,
    ref: string,
  ): Promise<{ path: string; startline: number; data: string }[]>;
}

const TREE_MAX_PAGES = 50; // × 100 entries
const TTL_MS = 5 * 60_000;
const TEXT_CACHE_MAX = 300;
/** Files read to look for a declaration, per request. */
const READ_BUDGET = 16;
const MAX_CANDIDATES = 12;

const treeCache = new Map<string, { at: number; paths: string[] }>();
const textCache = new Map<string, { at: number; text: string | null }>();

const CODE_EXT = ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte'];
const JVM_EXT = ['.kt', '.kts', '.java', '.groovy', '.scala'];

export interface ResolveInput {
  /** Cache scope: the repository id. */
  repoId: string;
  /** The head side: branch, tag or SHA. */
  ref: string;
  /** The file the click came from. */
  file: string;
  symbol?: string;
  importSpec?: string;
}

export async function resolveSymbol(r: SymbolReader, i: ResolveInput): Promise<SymbolCandidate[]> {
  const ctx = new Ctx(r, i.repoId, i.ref);
  const paths = await ctx.tree();
  const set = new Set(paths);
  if (i.importSpec !== undefined) {
    return resolveImport(i.importSpec, i.file, set, paths).map((path) => ({ path, line: null }));
  }
  const symbol = i.symbol!;
  const decl = declRegex(symbol);
  const text = await ctx.text(i.file);
  const specs = text === null ? [] : importsOf(text, i.file);

  // 1. An import that names the symbol (TS/JS `import { X } from`, Kotlin/Java `import a.b.X`).
  const named = specs.filter((s) => s.names.includes(symbol));
  const imported = uniq(specs.flatMap((s) => resolveImport(s.spec, i.file, set, paths)));
  const namedFiles = uniq(named.flatMap((s) => resolveImport(s.spec, i.file, set, paths)));
  if (namedFiles.length) {
    const found = await ctx.verify(namedFiles, decl);
    return found.length ? found : namedFiles.map((path) => ({ path, line: null }));
  }

  // 2. An imported file named after the symbol (Dart's `log_view_table.dart` for `LogViewTable`).
  const names = nameVariants(symbol);
  const byName = (p: string) => names.has(stem(p));
  const importedByName = imported.filter(byName);
  const verified = await ctx.verify(importedByName, decl);
  if (verified.length) return verified;

  // 3. Any imported file that declares it (a file holding several classes).
  const declaredInImport = await ctx.verify(
    imported.filter((p) => !importedByName.includes(p)),
    decl,
  );
  if (declaredInImport.length) return declaredInImport;

  // 4. A file anywhere in the repo named after it, same language first, nearest folder first.
  const lang = extOf(i.file);
  const treeByName = paths
    .filter(byName)
    .sort((a, b) => score(b, i.file, lang) - score(a, i.file, lang))
    .slice(0, MAX_CANDIDATES);
  const treeVerified = await ctx.verify(treeByName, decl);
  if (treeVerified.length) return treeVerified;

  // 5. GitLab code search (needs search on the instance; a failure is just no hits).
  const hits = await r.searchBlobs(symbol, i.ref).catch(() => []);
  const searched = await ctx.verify(
    uniq(hits.filter((h) => decl.test(h.data)).map((h) => h.path)),
    decl,
  );
  if (searched.length) return searched;

  return [...importedByName, ...treeByName]
    .slice(0, MAX_CANDIDATES)
    .map((path) => ({ path, line: null }));
}

class Ctx {
  private reads = 0;
  constructor(
    private r: SymbolReader,
    private repoId: string,
    private ref: string,
  ) {}

  async tree(): Promise<string[]> {
    const key = `${this.repoId}\n${this.ref}`;
    const hit = treeCache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.paths;
    // No tree (GitLab hiccup): imports cannot be matched, but code search still can.
    const paths = await this.r
      .listTree(this.ref, TREE_MAX_PAGES)
      .then((t) => t.paths)
      .catch(() => [] as string[]);
    treeCache.set(key, { at: Date.now(), paths });
    return paths;
  }

  async text(path: string): Promise<string | null> {
    const key = `${this.repoId}\n${this.ref}\n${path}`;
    const hit = textCache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.text;
    const text = await this.r.readRawFile(path, this.ref).catch(() => null);
    if (textCache.size >= TEXT_CACHE_MAX) textCache.delete(textCache.keys().next().value!);
    textCache.set(key, { at: Date.now(), text });
    return text;
  }

  /** The given files that declare the symbol, with the declaration's line. Reads at most `READ_BUDGET` files. */
  async verify(paths: readonly string[], decl: RegExp): Promise<SymbolCandidate[]> {
    const room = Math.max(0, READ_BUDGET - this.reads);
    const batch = paths.slice(0, room);
    this.reads += batch.length;
    const texts = await Promise.all(batch.map((p) => this.text(p)));
    const out: SymbolCandidate[] = [];
    batch.forEach((path, k) => {
      const line = declLine(texts[k] ?? null, decl);
      if (line !== null) out.push({ path, line });
    });
    return out;
  }
}

interface ImportSpec {
  spec: string;
  /** Names it brings in, when the syntax says (TS/JS named imports, JVM `import a.b.X`). */
  names: string[];
}

/** The import specifiers of a source file (Dart, TS/JS, Kotlin/Java/Scala/Groovy, Python `from x import`). */
export function importsOf(text: string, file: string): ImportSpec[] {
  const out: ImportSpec[] = [];
  const ext = extOf(file);
  if (ext === '.dart') {
    for (const m of text.matchAll(/^\s*(?:import|export|part)\s+['"]([^'"]+)['"]/gm))
      out.push({ spec: m[1]!, names: [] });
    return out;
  }
  if (JVM_EXT.includes(ext)) {
    for (const m of text.matchAll(/^\s*import\s+(?:static\s+)?([\w.]+)(?:\.\*)?\s*;?\s*$/gm)) {
      const parts = m[1]!.split('.');
      out.push({ spec: `jvm:${m[1]!}`, names: [parts[parts.length - 1]!] });
    }
    return out;
  }
  if (ext === '.py') {
    for (const m of text.matchAll(/^\s*from\s+([\w.]+)\s+import\s+([^\n#]+)/gm))
      out.push({ spec: `py:${m[1]!}`, names: idents(m[2]!) });
    return out;
  }
  for (const m of text.matchAll(
    /(?:import|export)\s+(?:type\s+)?([^'";]*?)\s*from\s*['"]([^'"]+)['"]/g,
  ))
    out.push({ spec: m[2]!, names: idents(m[1]!) });
  for (const m of text.matchAll(/(?:import\s*\(|require\s*\()\s*['"]([^'"]+)['"]/g))
    out.push({ spec: m[1]!, names: [] });
  for (const m of text.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm))
    out.push({ spec: m[1]!, names: [] });
  return out;
}

function idents(clause: string): string[] {
  // `Foo, { Bar as Baz, type Qux }` → the local names and the imported ones: a click can be on either.
  return clause.match(/[A-Za-z_$][\w$]*/g)?.filter((w) => w !== 'as' && w !== 'type') ?? [];
}

/** Repo paths an import specifier points to (may be several when only a path suffix is known). */
export function resolveImport(
  spec: string,
  from: string,
  set: ReadonlySet<string>,
  paths: readonly string[],
): string[] {
  if (spec.startsWith('dart:')) return [];
  if (spec.startsWith('package:')) {
    // `package:<pkg>/<rest>` → `<package root>/lib/<rest>`. Prefer the package root the importing file is in.
    const rest = spec.slice('package:'.length).split('/').slice(1).join('/');
    const tail = `lib/${rest}`;
    const hits = paths.filter((p) => p === tail || p.endsWith(`/${tail}`));
    return hits.sort((a, b) => common(b, from) - common(a, from));
  }
  if (spec.startsWith('jvm:')) {
    const rel = spec.slice(4).replace(/\./g, '/');
    return paths.filter((p) =>
      JVM_EXT.some((e) => p.endsWith(`/${rel}${e}`) || p === `${rel}${e}`),
    );
  }
  if (spec.startsWith('py:')) {
    const dotted = spec.slice(3);
    const lead = /^\.*/.exec(dotted)![0].length;
    const rel = dotted.slice(lead).replace(/\./g, '/');
    if (lead > 0) {
      let dir = dirname(from);
      for (let k = 1; k < lead; k++) dir = dirname(dir);
      return probe(join(dir, rel), set, ['.py', '/__init__.py']);
    }
    return paths.filter(
      (p) => p.endsWith(`/${rel}.py`) || p === `${rel}.py` || p.endsWith(`/${rel}/__init__.py`),
    );
  }
  if (spec.startsWith('.') || spec.startsWith('/') || extOf(from) === '.dart') {
    // Relative (Dart: any import without a scheme is relative).
    const target = spec.startsWith('/') ? spec.slice(1) : join(dirname(from), spec);
    return probe(target, set, CODE_EXT);
  }
  if (spec.startsWith('@/') || spec.startsWith('~/')) {
    // The usual `@/` → `src/` alias: match `<…>/src/<rest>` nearest to the importing file.
    const rest = spec.slice(2);
    const hits = paths.filter((p) => {
      for (const e of ['', ...CODE_EXT, ...CODE_EXT.map((x) => `/index${x}`)])
        if (p.endsWith(`/src/${rest}${e}`) || p === `src/${rest}${e}`) return true;
      return false;
    });
    return hits.sort((a, b) => common(b, from) - common(a, from));
  }
  return [];
}

function probe(target: string, set: ReadonlySet<string>, exts: readonly string[]): string[] {
  if (set.has(target)) return [target];
  for (const e of exts) if (set.has(`${target}${e}`)) return [`${target}${e}`];
  for (const e of exts) if (set.has(`${target}/index${e}`)) return [`${target}/index${e}`];
  return [];
}

/** `LogViewTable` → log_view_table, log-view-table, logviewtable, LogViewTable, logViewTable. */
export function nameVariants(symbol: string): Set<string> {
  const words = symbol
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s_]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
  return new Set([
    symbol,
    symbol.toLowerCase(),
    words.join('_'),
    words.join('-'),
    words.join(''),
    symbol.charAt(0).toLowerCase() + symbol.slice(1),
  ]);
}

function score(path: string, from: string, lang: string): number {
  return (extOf(path) === lang ? 1000 : 0) + common(path, from);
}

/** Length of the folder path two files share. */
function common(a: string, b: string): number {
  const x = a.split('/');
  const y = b.split('/');
  let n = 0;
  while (n < x.length - 1 && n < y.length - 1 && x[n] === y[n]) n++;
  return n;
}

function stem(path: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1);
  const dot = base.indexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

function extOf(path: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot) : '';
}

function dirname(path: string): string {
  const k = path.lastIndexOf('/');
  return k < 0 ? '' : path.slice(0, k);
}

/** Join and normalize (`a/b` + `../c` → `a/c`). Leading `..` past the root are dropped. */
function join(dir: string, rel: string): string {
  const out: string[] = dir ? dir.split('/') : [];
  for (const part of rel.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

function uniq<T>(xs: readonly T[]): T[] {
  return [...new Set(xs)];
}
