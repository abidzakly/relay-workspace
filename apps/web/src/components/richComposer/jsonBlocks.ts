/**
 * ` ```json ` blocks: minified when a message goes to the agent (same data, fewer tokens), indented again wherever a
 * person reads or edits it.
 */

/** Every ` ```json ` block that parses, minified: the agent reads the same data in fewer tokens. */
export function minifyJsonBlocks(md: string): string {
  return md.replace(
    /^( {0,3})(`{3,}|~{3,})json[ \t]*\n([\s\S]*?)\n\1\2[ \t]*$/gim,
    (all, indent: string, fence: string, body: string) => {
      try {
        return `${indent}${fence}json\n${JSON.stringify(JSON.parse(body))}\n${indent}${fence}`;
      } catch {
        return all;
      }
    },
  );
}

/** Every ` ```json ` block that parses, indented again (a minified one sent earlier, shown again for editing). */
export function prettyJsonBlocks(md: string): string {
  return md.replace(
    /^( {0,3})(`{3,}|~{3,})json[ \t]*\n([\s\S]*?)\n\1\2[ \t]*$/gim,
    (all, indent: string, fence: string, body: string) => {
      try {
        return `${indent}${fence}json\n${JSON.stringify(JSON.parse(body), null, 2)}\n${indent}${fence}`;
      } catch {
        return all;
      }
    },
  );
}
