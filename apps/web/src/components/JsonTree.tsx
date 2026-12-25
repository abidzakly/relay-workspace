import { ChevronRight, Copy } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toastCopied } from '@/components/toast';
import { cn } from '@/lib/utils';

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/** `$.data[0].id`, `$["odd key"]`: a JSONPath-style path to a node. */
export function childPath(parent: string, key: string | number): string {
  if (typeof key === 'number') return `${parent}[${key}]`;
  return /^[A-Za-z_$][\w$]*$/.test(key) ? `${parent}.${key}` : `${parent}[${JSON.stringify(key)}]`;
}

/** The text parsed as JSON, or undefined when it is not JSON (only objects and arrays count: a tree needs nodes). */
export function parseJsonTree(text: string): Json | undefined {
  const t = text.trim();
  if (!/^[[{]/.test(t)) return undefined;
  try {
    return JSON.parse(t) as Json;
  } catch {
    return undefined;
  }
}

const copy = (text: string) => void navigator.clipboard?.writeText(text).then(() => toastCopied());

/**
 * JSON as a tree: objects and arrays fold (two levels open at first), each row copies its value or its path. For the
 * Cockpit's ` ```json ` blocks, next to their raw text.
 */
export function JsonTree({ value, className }: { value: unknown; className?: string }) {
  const { t } = useTranslation();
  // A new generation re-mounts the nodes with every fold open (or closed).
  const [all, setAll] = useState<{ open: boolean | null; gen: number }>({ open: null, gen: 0 });
  return (
    <div className={cn('grid gap-1 font-mono text-[0.8125rem] leading-6', className)}>
      <div className="flex gap-1 font-sans text-xs">
        {([true, false] as const).map((open) => (
          <button
            key={String(open)}
            type="button"
            onClick={() => setAll((a) => ({ open, gen: a.gen + 1 }))}
            className="rounded-control px-1.5 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {open ? t('chatView.json.expandAll') : t('chatView.json.collapseAll')}
          </button>
        ))}
      </div>
      <div role="tree" className="overflow-x-auto">
        <Node key={all.gen} name={null} value={value as Json} path="$" depth={0} force={all.open} />
      </div>
    </div>
  );
}

function Node({
  name,
  value,
  path,
  depth,
  force,
}: {
  name: string | number | null;
  value: Json;
  path: string;
  depth: number;
  force: boolean | null;
}) {
  const { t } = useTranslation();
  const branch = value !== null && typeof value === 'object';
  const [open, setOpen] = useState(force ?? depth < 2);
  const entries: [string | number, Json][] = !branch
    ? []
    : Array.isArray(value)
      ? value.map((v, i) => [i, v])
      : Object.entries(value);
  const label =
    name === null ? null : (
      <span className={typeof name === 'number' ? 'text-muted-foreground' : 'text-emphasis'}>
        {typeof name === 'number' ? name : JSON.stringify(name)}
        <span className="text-muted-foreground">: </span>
      </span>
    );
  const row = (
    <div className="group/jrow flex min-w-max items-center gap-1 rounded-sm pr-1 hover:bg-accent/60">
      {branch ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="grid size-4 place-items-center text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ChevronRight
            className={cn('size-3.5 transition-transform', open && 'rotate-90')}
            aria-hidden
          />
        </button>
      ) : (
        <span className="size-4" aria-hidden />
      )}
      {label}
      {branch ? (
        <button type="button" onClick={() => setOpen((o) => !o)} className="text-muted-foreground">
          {Array.isArray(value) ? '[' : '{'}
          {!open && (
            <>
              <span className="px-1 font-sans text-xs">
                {Array.isArray(value)
                  ? t('chatView.json.items', { count: entries.length })
                  : t('chatView.json.keys', { count: entries.length })}
              </span>
              {Array.isArray(value) ? ']' : '}'}
            </>
          )}
        </button>
      ) : (
        <Leaf value={value} />
      )}
      <span className="ml-2 flex gap-0.5 opacity-0 group-hover/jrow:opacity-100 focus-within:opacity-100">
        <button
          type="button"
          title={t('chatView.json.copyValue')}
          aria-label={t('chatView.json.copyValue')}
          onClick={() => copy(branch ? JSON.stringify(value, null, 2) : String(value))}
          className="grid size-5 place-items-center rounded-sm text-muted-foreground hover:bg-card hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Copy className="size-3" aria-hidden />
        </button>
        <button
          type="button"
          title={t('chatView.json.copyPath', { path })}
          aria-label={t('chatView.json.copyPath', { path })}
          onClick={() => copy(path)}
          className="rounded-sm px-1 font-sans text-[0.6875rem] text-muted-foreground hover:bg-card hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          $.
        </button>
      </span>
    </div>
  );
  return (
    <div role="treeitem" aria-expanded={branch ? open : undefined}>
      {row}
      {branch && open && (
        <>
          <div role="group" className="ml-[0.45rem] border-l border-hairline pl-2.5">
            {entries.map(([k, v]) => (
              <Node
                key={k}
                name={k}
                value={v}
                path={childPath(path, k)}
                depth={depth + 1}
                force={force}
              />
            ))}
          </div>
          <div className="pl-5 text-muted-foreground">{Array.isArray(value) ? ']' : '}'}</div>
        </>
      )}
    </div>
  );
}

function Leaf({ value }: { value: Json }) {
  if (value === null) return <span className="text-muted-foreground italic">null</span>;
  if (typeof value === 'string')
    return (
      <span className="break-all whitespace-pre-wrap text-success">{JSON.stringify(value)}</span>
    );
  if (typeof value === 'number') return <span className="text-warning">{value}</span>;
  return <span className="text-emphasis">{String(value)}</span>;
}
