import { Plus, Search, X } from 'lucide-react';
import { useEffect, useMemo, useState, type ClipboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  NOTION_DOCS_MAX,
  NOTION_LABEL_RE,
  notionLabelFor,
  notionLinksIn,
  parseNotionRef,
  type NotionDocLink,
} from '@relay/shared';
import type { MentionNotion } from '@/components/mention/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiError, describeError } from '@/lib/api';
import { useNotionTitles } from '@/lib/notionDocsApi';
import { NotionPagePicker } from './NotionPagePicker';

/**
 * Notion docs with a label each, mentionable as `@notion:<label>` next to them. A row takes a page picked from the
 * search, a pasted Notion link, or a page id. Each page is looked up as it is added: a database, or a page the Notion
 * connection cannot see, is flagged before the start. A label left empty is made from the page title, without AI.
 */

export interface NotionRow {
  /** What was pasted or picked: a link or a page id. */
  input: string;
  /** Empty while the automatic label is still being made. */
  label: string;
  /** Made by Relay, not typed. */
  auto: boolean;
}

export const EMPTY_NOTION_ROWS: NotionRow[] = [];

export type NotionRowProblem =
  | { code: 'notNotion'; link: string }
  | { code: 'database' }
  | { code: 'unreadable'; message: string }
  | { code: 'dupPage' }
  | { code: 'badLabel' }
  | { code: 'dupLabel' }
  | { code: 'pending' };

const filled = (rows: readonly NotionRow[]) => rows.filter((r) => r.input.trim());
const pageOf = (r: NotionRow) => parseNotionRef(r.input)?.pageId ?? null;

/** Why one row cannot be used yet, or null. `lookup` is the title query of that row. */
function rowProblem(
  row: NotionRow,
  rows: readonly NotionRow[],
  lookup: { error: unknown; isFetching: boolean } | undefined,
): NotionRowProblem | null {
  const raw = row.input.trim();
  if (!raw) return null;
  const pageId = pageOf(row);
  if (!pageId) return { code: 'notNotion', link: raw.slice(0, 60) };
  if (
    filled(rows).filter((r) => pageOf(r) === pageId).length > 1 &&
    rows.find((r) => pageOf(r) === pageId) !== row
  )
    return { code: 'dupPage' };
  if (lookup?.error) {
    const e = lookup.error;
    if (e instanceof ApiError && e.code === 'notion_doc_database') return { code: 'database' };
    return { code: 'unreadable', message: describeError(e) };
  }
  if (!row.label)
    return row.auto || lookup?.isFetching ? { code: 'pending' } : { code: 'badLabel' };
  if (!NOTION_LABEL_RE.test(row.label)) return { code: 'badLabel' };
  if (filled(rows).filter((r) => r.label === row.label).length > 1) return { code: 'dupLabel' };
  return null;
}

/** The rows' title lookups, in row order. */
function useLookups(rows: readonly NotionRow[]) {
  return useNotionTitles(rows.map((r) => pageOf(r)));
}

/**
 * The first problem of each list of rows, or null (a hook: one title lookup per page, shared with the fields). Bulk
 * start passes every card's rows at once.
 */
export function useNotionProblems(
  lists: readonly (readonly NotionRow[])[],
): (NotionRowProblem | null)[] {
  const lookups = useNotionTitles(lists.flatMap((rows) => rows.map((r) => pageOf(r))));
  let at = 0;
  return lists.map((rows) => {
    let first: NotionRowProblem | null = null;
    for (const r of rows) {
      const p = rowProblem(r, rows, lookups[at++]);
      if (p && !first) first = p;
    }
    return first;
  });
}

/**
 * Title lookups and automatic labels for a list of rows (the chat composer's attached docs), and each row's problem.
 */
export function useNotionRows(rows: readonly NotionRow[], onChange: (rows: NotionRow[]) => void) {
  const lookups = useLookups(rows);
  useAutoLabels(rows, lookups, onChange);
  return rows.map((r, i) => ({
    title: lookups[i]?.data?.title ?? null,
    problem: rowProblem(r, rows, lookups[i]),
  }));
}

/** A problem as the person reads it (null: still being read). */
export function useNotionProblemText(): (p: NotionRowProblem) => string | null {
  const { t } = useTranslation();
  return (p) =>
    p.code === 'notNotion'
      ? t('notion.docs.notNotion', { link: p.link })
      : p.code === 'database'
        ? t('notion.docs.database')
        : p.code === 'unreadable'
          ? p.message
          : p.code === 'dupPage'
            ? t('notion.docs.dupPage')
            : p.code === 'badLabel'
              ? t('notion.docs.badLabel')
              : p.code === 'dupLabel'
                ? t('notion.docs.dupLabel')
                : null;
}

/** The docs as the API takes them. */
export function notionLinksOf(rows: readonly NotionRow[]): NotionDocLink[] {
  const out: NotionDocLink[] = [];
  for (const r of filled(rows)) {
    const pageId = pageOf(r);
    if (!pageId || !r.label || out.some((o) => o.pageId === pageId)) continue;
    out.push({ pageId, url: r.input.trim(), label: r.label, auto: r.auto });
  }
  return out;
}

/** What `@notion:` suggests for these rows. */
export function notionMentionsOf(rows: readonly NotionRow[]): MentionNotion[] {
  return notionLinksOf(rows).map((l) => ({ label: l.label, url: l.url, auto: l.auto }));
}

/** A label typed by hand: lower case, dashes for anything else. */
const cleanLabel = (v: string): string =>
  v
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 40);

/** Gives each unlabelled row its automatic label once Notion answered with the title (or could not). */
function useAutoLabels(
  rows: readonly NotionRow[],
  lookups: ReturnType<typeof useLookups>,
  onChange: (rows: NotionRow[]) => void,
) {
  const key = lookups
    .map((q, i) =>
      rows[i]?.auto && !rows[i]?.label && !q.isFetching && (q.data || q.isError)
        ? `${i}:${q.data?.title ?? ''}:${q.isError}`
        : '',
    )
    .join('|');
  useEffect(() => {
    const taken = rows.filter((r) => r.label).map((r) => r.label);
    let changed = false;
    const next = rows.map((r, i) => {
      const q = lookups[i];
      if (!r.auto || r.label || !q || q.isFetching || q.isError || !q.data) return r;
      const label = notionLabelFor(q.data.title, taken);
      taken.push(label);
      changed = true;
      return { ...r, label };
    });
    if (changed) onChange(next);
    // `key` holds what changed in the lookups; the rows are read as they are now.
  }, [key]);
}

export function NotionDocsField({
  value,
  onChange,
  disabled,
  found,
  excludePageId,
}: {
  value: readonly NotionRow[];
  onChange: (rows: NotionRow[]) => void;
  disabled?: boolean;
  /** Links found in the card body: Notion pages among them are offered as one-click adds, never added by themselves. */
  found?: readonly string[];
  /** The card's own page: not offered. */
  excludePageId?: string | null;
}) {
  const { t } = useTranslation();
  const rows = value;
  const lookups = useLookups(rows);
  useAutoLabels(rows, lookups, onChange);
  const [picking, setPicking] = useState(false);
  const [draft, setDraft] = useState('');
  const full = filled(rows).length >= NOTION_DOCS_MAX;
  const pageIds = rows.map(pageOf).filter((p): p is string => !!p);

  const set = (next: NotionRow[]) => onChange(next.slice(0, NOTION_DOCS_MAX));
  const patch = (i: number, p: Partial<NotionRow>) =>
    set(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const addInputs = (inputs: readonly string[]) => {
    const add = inputs
      .map((s) => s.trim())
      .filter(Boolean)
      .map((input) => ({ input, label: '', auto: true }));
    if (add.length) set([...rows, ...add]);
  };

  const suggestions = useMemo(() => {
    if (!found?.length) return [];
    const exclude = excludePageId ? parseNotionRef(excludePageId)?.pageId : null;
    return notionLinksIn(found.join(' ')).filter(
      (l) => l.pageId !== exclude && !pageIds.includes(l.pageId),
    );
  }, [found, excludePageId, pageIds.join(',')]);
  const suggestionTitles = useNotionTitles(suggestions.map((s) => s.pageId));

  const problemText = useNotionProblemText();

  const onPasteDraft = (e: ClipboardEvent<HTMLInputElement>) => {
    const parts = e.clipboardData.getData('text').split(/\s+/).filter(Boolean);
    if (parts.length < 2) return;
    e.preventDefault();
    e.stopPropagation();
    addInputs(parts);
    setDraft('');
  };

  const auto = filled(rows).filter((r) => r.auto && r.label);

  return (
    <div className="grid gap-1 text-xs text-muted-foreground">
      <span>{t('notion.docs.label')}</span>
      {rows.map((row, i) => {
        const problem = rowProblem(row, rows, lookups[i]);
        const text = problem ? problemText(problem) : null;
        const title = lookups[i]?.data?.title;
        return (
          <div key={i} className="grid gap-1">
            <div className="flex items-center gap-1">
              <Input
                value={row.input}
                maxLength={2_000}
                disabled={disabled}
                onChange={(e) =>
                  patch(
                    i,
                    row.auto ? { input: e.target.value, label: '' } : { input: e.target.value },
                  )
                }
                aria-label={t('notion.docs.inputLabel')}
                aria-invalid={!!problem && problem.code !== 'pending'}
                title={title || undefined}
                className="min-w-0 flex-[3] text-sm text-foreground"
              />
              <div className="relative min-w-0 flex-[2]">
                <span
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 font-mono text-xs text-muted-foreground"
                >
                  @notion:
                </span>
                <Input
                  value={row.label}
                  maxLength={40}
                  disabled={disabled || !row.input.trim()}
                  onChange={(e) => {
                    const label = cleanLabel(e.target.value);
                    patch(i, { label, auto: !label });
                  }}
                  placeholder={
                    problem?.code === 'pending'
                      ? t('notion.docs.labelPending')
                      : t('notion.docs.labelPlaceholder')
                  }
                  aria-label={t('notion.docs.labelInput')}
                  title={t('notion.docs.labelHint')}
                  aria-invalid={
                    !!problem && (problem.code === 'badLabel' || problem.code === 'dupLabel')
                  }
                  className="pl-[4.75rem] font-mono text-sm text-foreground"
                />
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-8 shrink-0"
                disabled={disabled}
                aria-label={t('notion.docs.remove')}
                title={t('notion.docs.remove')}
                onClick={() => set(rows.filter((_, j) => j !== i))}
              >
                <X className="size-4" aria-hidden />
              </Button>
            </div>
            {title && !problem && <span className="truncate text-foreground/80">{title}</span>}
            {text && <span className="text-destructive">{text}</span>}
          </div>
        );
      })}
      {!full && (
        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            addInputs([draft]);
            setDraft('');
          }}
        >
          <Input
            value={draft}
            maxLength={2_000}
            disabled={disabled}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={onPasteDraft}
            onBlur={() => {
              if (draft.trim()) {
                addInputs([draft]);
                setDraft('');
              }
            }}
            placeholder={t('notion.docs.placeholder')}
            aria-label={t('notion.docs.inputLabel')}
            className="min-w-0 flex-1 text-sm text-foreground"
          />
          <Button
            type="submit"
            size="sm"
            variant="outline"
            className="h-8 shrink-0 text-xs"
            disabled={disabled || !draft.trim()}
          >
            <Plus className="size-3.5" aria-hidden />
            {t('notion.docs.add')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 shrink-0 text-xs"
            disabled={disabled}
            aria-expanded={picking}
            onClick={() => setPicking((p) => !p)}
          >
            <Search className="size-3.5" aria-hidden />
            {t('notion.docs.search')}
          </Button>
        </form>
      )}
      {picking && !full && (
        <NotionPagePicker
          picked={pageIds}
          disabled={disabled}
          onClose={() => setPicking(false)}
          onPick={(hit) => {
            const taken = rows.filter((r) => r.label).map((r) => r.label);
            set([
              ...rows,
              {
                input: hit.url ?? hit.pageId,
                label: notionLabelFor(hit.title, taken),
                auto: true,
              },
            ]);
          }}
        />
      )}
      {suggestions.length > 0 && !full && (
        <div className="flex flex-wrap items-center gap-1">
          <span>{t('notion.docs.found')}</span>
          {suggestions.map((s, i) => {
            const q = suggestionTitles[i];
            if (q?.isError) return null;
            const title = q?.data?.title || t('notion.docs.untitled');
            return (
              <Button
                key={s.pageId}
                type="button"
                size="sm"
                variant="outline"
                className="h-6 max-w-[16rem] px-2 text-2xs"
                disabled={disabled || !q?.data}
                title={s.url}
                onClick={() => addInputs([s.url])}
              >
                <Plus className="size-3" aria-hidden />
                <span className="truncate">{t('notion.docs.foundAdd', { title })}</span>
              </Button>
            );
          })}
        </div>
      )}
      {auto.length > 0 && (
        <p className="text-foreground/80">
          {t('notion.docs.autoLabels', {
            labels: auto.map((r) => `@notion:${r.label}`).join(', '),
          })}
        </p>
      )}
      <span>{t('notion.docs.hint', { max: NOTION_DOCS_MAX })}</span>
    </div>
  );
}
