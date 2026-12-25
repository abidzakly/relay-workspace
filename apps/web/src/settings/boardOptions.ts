import type { GlobalConfigPublic } from '@relay/shared';
import { useNotionSchema } from '@/lib/oauthApi';

/**
 * The option names of one column of the Notion board (Type, Severity…), read live from Notion. `connected` is false
 * when the board cannot be read (no data source yet, not signed in): callers fall back to what is saved.
 */
export function useBoardColumnOptions(
  settings: GlobalConfigPublic,
  column: string,
): { options: string[]; connected: boolean; loading: boolean } {
  const q = useNotionSchema(settings.notion.dataSourceId);
  const want = column.trim().toLowerCase();
  const prop = q.data?.props.find((p) => p.name.trim().toLowerCase() === want);
  return {
    options: prop?.options ?? [],
    connected: !!prop,
    loading: !!settings.notion.dataSourceId && q.isPending,
  };
}

/** `a` first, then whatever `b` adds, each name once (compared like the KPI engine: case and spaces ignored). */
export function mergeNames(a: readonly string[], b: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const n of [...a, ...b]) {
    const k = n.trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(n);
  }
  return out;
}
