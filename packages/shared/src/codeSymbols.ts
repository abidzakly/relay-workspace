/**
 * Code viewer "go to definition": where a class-like name is declared in a source file. One loose pattern across
 * languages (Dart, TS/JS, Kotlin/Java, Swift, Python…): optional modifiers, a declaration keyword, then the name.
 */

/** 1-based line of the first declaration in `text`, or null. */
export function declLine(text: string | null, decl: RegExp): number | null {
  if (text === null) return null;
  const m = new RegExp(decl.source, 'm').exec(text);
  if (!m) return null;
  let line = 1;
  for (let k = 0; k < m.index; k++) if (text.charCodeAt(k) === 10) line++;
  return line;
}

const MODIFIERS =
  '(?:(?:export|default|declare|public|private|protected|internal|abstract|sealed|final|base|interface|data|open|static|inline|value|mixin|partial|readonly|async)\\s+)*';
const KINDS =
  '(?:class|enum|mixin|extension(?:\\s+type)?|typedef|interface|type|struct|protocol|object|trait|record|const|function|fun|def|let|var|val)';

export function declRegex(symbol: string): RegExp {
  const s = symbol.replace(/\$/g, '\\$');
  return new RegExp(`^[ \\t]*${MODIFIERS}${KINDS}\\s+${s}\\b`, 'm');
}
