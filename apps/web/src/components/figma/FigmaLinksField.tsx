import { useQueries } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useEffect, useRef, type ClipboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  FIGMA_LABEL_RE,
  FIGMA_LINKS_MAX,
  numberedLabel,
  parseFigmaUrl,
  slugLabel,
  uniqueLabel,
  type FigmaLink,
} from '@relay/shared';
import type { MentionFigma } from '@/components/mention/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { get } from '@/lib/api';

/**
 * Figma node links with a label each, mentionable as `@figma:<label>` in the text fields next to them. A link left
 * unlabelled gets one without AI: its Figma name (read through the Figma MCP bridge), else `figma-<n>`. Once given, a
 * label stays, so a mention keeps pointing at the same node.
 */

export interface FigmaRow {
  url: string;
  /** Empty while the automatic label is still being made. */
  label: string;
  /** Made by Relay, not typed. */
  auto: boolean;
}

export const EMPTY_FIGMA_ROWS: FigmaRow[] = [{ url: '', label: '', auto: true }];

export type FigmaRowProblem =
  | { code: 'notFigma'; link: string }
  | { code: 'noNode' }
  | { code: 'badLabel' }
  | { code: 'dupLabel' }
  | { code: 'pending' };

/** Rows that hold a link. */
const filled = (rows: readonly FigmaRow[]) => rows.filter((r) => r.url.trim());

/** Why one row cannot be used, or null. A link must point at a node: a whole file is too big. */
export function figmaRowProblem(row: FigmaRow, rows: readonly FigmaRow[]): FigmaRowProblem | null {
  const url = row.url.trim();
  if (!url) return null;
  const p = parseFigmaUrl(url);
  if (!p) return { code: 'notFigma', link: url.slice(0, 60) };
  if (!p.nodeId) return { code: 'noNode' };
  if (!row.label) return row.auto ? { code: 'pending' } : { code: 'badLabel' };
  if (!FIGMA_LABEL_RE.test(row.label)) return { code: 'badLabel' };
  if (filled(rows).filter((r) => r.label === row.label).length > 1) return { code: 'dupLabel' };
  return null;
}

/** The first problem of the rows, or null. */
export function figmaRowsProblem(rows: readonly FigmaRow[]): FigmaRowProblem | null {
  for (const r of rows) {
    const p = figmaRowProblem(r, rows);
    if (p) return p;
  }
  return null;
}

/** The links as the API takes them. */
export function figmaLinksOf(rows: readonly FigmaRow[]): FigmaLink[] {
  return filled(rows).map((r) => ({ url: r.url.trim(), label: r.label, auto: r.auto }));
}

/** What `@figma:` suggests for these rows. */
export function figmaMentionsOf(rows: readonly FigmaRow[]): MentionFigma[] {
  return filled(rows)
    .filter((r) => r.label)
    .map((r) => ({ label: r.label, url: r.url.trim(), auto: r.auto }));
}

/** Rows from saved links (an edit, a draft). */
export function figmaRowsOf(links: readonly FigmaLink[] | undefined): FigmaRow[] {
  return links?.length ? links.map((l) => ({ ...l })) : EMPTY_FIGMA_ROWS;
}

/** A label typed by hand: lower case, dashes for anything else. */
const cleanLabel = (v: string): string =>
  v
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 40);

/**
 * Gives each unlabelled node link its automatic label once the bridge answered (or could not). Runs on the latest
 * rows, so an edit made meanwhile is kept.
 */
function useAutoLabels(rows: readonly FigmaRow[], onChange: (rows: FigmaRow[]) => void) {
  const wanted = rows.map((r) => {
    const p = r.auto && !r.label ? parseFigmaUrl(r.url.trim()) : null;
    return p?.nodeId ? { fileKey: p.fileKey, nodeId: p.nodeId } : null;
  });
  const names = useQueries({
    queries: wanted.map((w) => ({
      queryKey: ['figma', 'node-name', w?.fileKey ?? '', w?.nodeId ?? ''],
      queryFn: () =>
        get<{ name: string | null }>(
          `/api/figma/node-name?file=${encodeURIComponent(w!.fileKey)}&node=${encodeURIComponent(w!.nodeId)}`,
        ),
      enabled: !!w,
      staleTime: 5 * 60_000,
      retry: false,
    })),
  });
  const settled = names.map((q, i) => (wanted[i] && !q.isFetching ? q : null));
  const key = settled.map((q, i) => (q ? `${i}:${q.data?.name ?? ''}:${q.isError}` : '')).join('|');
  useEffect(() => {
    if (!settled.some(Boolean)) return;
    const taken = rows.filter((r) => r.label).map((r) => r.label);
    let changed = false;
    const next = rows.map((r, i) => {
      const q = settled[i];
      if (!q || r.label || !r.auto) return r;
      const slug = q.data?.name ? slugLabel(q.data.name) : '';
      const label = slug ? uniqueLabel(slug, taken) : numberedLabel(taken);
      taken.push(label);
      changed = true;
      return { ...r, label };
    });
    if (changed) onChange(next);
    // `key` holds what changed in `settled`; the rows are read as they are now.
  }, [key]);
}

/**
 * One row per link: the link and its label. Pasting several links into one input splits them into rows. Under the
 * rows, the labels Relay made are listed, so the person knows what to mention.
 */
export function FigmaLinksField({
  value,
  onChange,
  disabled,
  hint,
}: {
  value: readonly FigmaRow[];
  onChange: (rows: FigmaRow[]) => void;
  disabled?: boolean;
  /** Line next to "Add Figma link". */
  hint?: string;
}) {
  const { t } = useTranslation();
  const rows = value.length ? value : EMPTY_FIGMA_ROWS;
  /** Set by "Add Figma link": the new row takes the focus once it renders. */
  const focusNew = useRef(false);
  useAutoLabels(rows, onChange);

  const set = (next: FigmaRow[]) => onChange(next.length ? next : EMPTY_FIGMA_ROWS);
  const patch = (i: number, p: Partial<FigmaRow>) =>
    set(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const problemText = (p: FigmaRowProblem) =>
    p.code === 'notFigma'
      ? t('cockpit.brief.figmaNotFigma', { link: p.link })
      : p.code === 'noNode'
        ? t('cockpit.brief.figmaNoNode')
        : p.code === 'badLabel'
          ? t('cockpit.brief.figmaBadLabel')
          : p.code === 'dupLabel'
            ? t('cockpit.brief.figmaDupLabel')
            : null;

  const onPaste = (i: number, e: ClipboardEvent<HTMLInputElement>) => {
    const links = e.clipboardData.getData('text').split(/\s+/).filter(Boolean);
    if (links.length < 2) return;
    e.preventDefault();
    e.stopPropagation();
    const added = links.map((url) => ({ url, label: '', auto: true }));
    const next = [...rows.slice(0, i), ...added, ...rows.slice(i + 1)].filter(
      (r, j, all) => r.url.trim() || j === all.length - 1,
    );
    set(next.slice(0, FIGMA_LINKS_MAX));
  };

  const auto = rows.filter((r) => r.url.trim() && r.auto && r.label);

  return (
    <div className="grid gap-1 text-xs text-muted-foreground">
      <span>{t('cockpit.brief.figmaLabel')}</span>
      {rows.map((row, i) => {
        const problem = figmaRowProblem(row, rows);
        const text = problem ? problemText(problem) : null;
        return (
          <div key={i} className="grid gap-1">
            <div className="flex items-center gap-1">
              <Input
                ref={(el) => {
                  if (el && focusNew.current && i === rows.length - 1) {
                    focusNew.current = false;
                    el.focus();
                  }
                }}
                value={row.url}
                maxLength={1_000}
                disabled={disabled}
                // A new link gets a new automatic label, unless the person typed one.
                onChange={(e) =>
                  patch(i, row.auto ? { url: e.target.value, label: '' } : { url: e.target.value })
                }
                onPaste={(e) => onPaste(i, e)}
                placeholder={t('cockpit.brief.figmaPlaceholder')}
                aria-label={t('cockpit.brief.figmaLabel')}
                aria-invalid={!!problem && problem.code !== 'pending'}
                className="min-w-0 flex-[3] text-sm text-foreground"
              />
              <div className="relative min-w-0 flex-[2]">
                <span
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 font-mono text-xs text-muted-foreground"
                >
                  @figma:
                </span>
                <Input
                  value={row.label}
                  maxLength={40}
                  disabled={disabled || !row.url.trim()}
                  onChange={(e) => {
                    const label = cleanLabel(e.target.value);
                    // Cleared: Relay labels it again.
                    patch(i, { label, auto: !label });
                  }}
                  placeholder={
                    problem?.code === 'pending'
                      ? t('cockpit.brief.figmaLabelPending')
                      : t('cockpit.brief.figmaLabelPlaceholder')
                  }
                  aria-label={t('cockpit.brief.figmaLabelInput')}
                  title={t('cockpit.brief.figmaLabelHint')}
                  aria-invalid={
                    !!problem && (problem.code === 'badLabel' || problem.code === 'dupLabel')
                  }
                  className="pl-[4.25rem] font-mono text-sm text-foreground"
                />
              </div>
              {(rows.length > 1 || row.url) && (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-8 shrink-0"
                  disabled={disabled}
                  aria-label={t('cockpit.brief.figmaRemove')}
                  title={t('cockpit.brief.figmaRemove')}
                  onClick={() => set(rows.filter((_, j) => j !== i))}
                >
                  <X className="size-4" aria-hidden />
                </Button>
              )}
            </div>
            {text && <span className="text-destructive">{text}</span>}
          </div>
        );
      })}
      {auto.length > 0 && (
        <p className="text-foreground/80">
          {t('cockpit.brief.figmaAutoLabels', {
            labels: auto.map((r) => `@figma:${r.label}`).join(', '),
          })}
        </p>
      )}
      <div className="flex items-start gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 shrink-0 text-xs"
          disabled={
            disabled || rows.length >= FIGMA_LINKS_MAX || !rows[rows.length - 1]?.url.trim()
          }
          onClick={() => {
            focusNew.current = true;
            set([...rows, { url: '', label: '', auto: true }]);
          }}
        >
          <Plus className="size-3.5" aria-hidden />
          {t('cockpit.brief.figmaAdd')}
        </Button>
        <span className="min-w-0 flex-1">
          {hint ?? t('cockpit.brief.figmaHint', { max: FIGMA_LINKS_MAX })}
        </span>
      </div>
    </div>
  );
}
