import { BookOpen, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NOTION_DOCS_MAX, notionLabelFor, notionLinksIn, parseNotionRef } from '@relay/shared';
import {
  useNotionProblemText,
  useNotionRows,
  type NotionRow,
} from '@/components/notion/NotionDocsField';
import { NotionPagePicker } from '@/components/notion/NotionPagePicker';
import { Spinner } from '@/components/loading';
import { Button } from '@/components/ui/button';

/**
 * The chat composer's Notion docs: a bar when the draft links Notion pages not attached yet ("Attach it" / keep as a
 * link), the search picker, and the docs that go with the next message. Relay reads and saves each one when the
 * message is sent; the agent then knows it as `@notion:<label>`.
 */
export function ChatNotionDocs({
  text,
  rows,
  onChange,
  picking,
  onClosePicker,
  disabled,
  known,
}: {
  /** The draft: Notion links in it are offered for attaching. */
  text: string;
  rows: readonly NotionRow[];
  onChange: (rows: NotionRow[]) => void;
  picking: boolean;
  onClosePicker: () => void;
  disabled?: boolean;
  /** Page labels the session already has: a doc attached again keeps its label (the server sees to it). */
  known?: readonly string[];
}) {
  const { t } = useTranslation();
  const state = useNotionRows(rows, onChange);
  const problemText = useNotionProblemText();
  const [dismissed, setDismissed] = useState<readonly string[]>([]);
  const pageIds = rows.map((r) => parseNotionRef(r.input)?.pageId).filter((p): p is string => !!p);
  const linked = useMemo(() => notionLinksIn(text), [text]);
  const offer = linked.filter((l) => !pageIds.includes(l.pageId) && !dismissed.includes(l.pageId));
  const full = rows.length >= NOTION_DOCS_MAX;
  const add = (inputs: { input: string; label?: string }[]) =>
    onChange(
      [...rows, ...inputs.map((i) => ({ input: i.input, label: i.label ?? '', auto: true }))].slice(
        0,
        NOTION_DOCS_MAX,
      ),
    );

  return (
    <>
      {offer.length > 0 && !full && (
        <div className="mx-3 mt-3 flex flex-wrap items-center gap-2 rounded-xl border bg-muted/40 px-3 py-2 text-xs">
          <BookOpen className="size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 text-muted-foreground">
            {t('notion.chat.pasted', { count: offer.length })}
          </span>
          <Button
            size="sm"
            className="h-7 px-2.5 text-xs"
            disabled={disabled}
            onClick={() => add(offer.map((o) => ({ input: o.url })))}
          >
            {t('notion.chat.attachPasted', { count: offer.length })}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2.5 text-xs"
            onClick={() => setDismissed((d) => [...d, ...offer.map((o) => o.pageId)])}
          >
            {t('notion.chat.dismiss')}
          </Button>
        </div>
      )}
      {picking && (
        <div className="mx-3 mt-3">
          <NotionPagePicker
            picked={pageIds}
            disabled={disabled || full}
            onClose={onClosePicker}
            onPick={(hit) => {
              const taken = [...(known ?? []), ...rows.map((r) => r.label).filter(Boolean)];
              add([{ input: hit.url ?? hit.pageId, label: notionLabelFor(hit.title, taken) }]);
            }}
          />
        </div>
      )}
      {rows.length > 0 && (
        <div className="grid gap-1 px-4 pt-3 text-xs">
          <span className="text-muted-foreground">{t('notion.chat.attached')}</span>
          <ul className="flex flex-wrap gap-1.5">
            {rows.map((r, i) => {
              const s = state[i];
              const problem = s?.problem;
              const msg = problem ? problemText(problem) : null;
              return (
                <li
                  key={`${r.input}-${i}`}
                  title={msg ?? s?.title ?? r.input}
                  className={
                    msg
                      ? 'flex max-w-full items-center gap-1 rounded-control border border-destructive/60 py-0.5 pr-0.5 pl-2 text-destructive'
                      : 'flex max-w-full items-center gap-1 rounded-control border border-hairline py-0.5 pr-0.5 pl-2'
                  }
                >
                  {problem?.code === 'pending' ? (
                    <Spinner className="size-3" aria-hidden />
                  ) : (
                    <BookOpen className="size-3 shrink-0 opacity-75" aria-hidden />
                  )}
                  <span className="font-mono">{r.label ? `@notion:${r.label}` : '…'}</span>
                  {s?.title && (
                    <span className="min-w-0 truncate text-muted-foreground">{s.title}</span>
                  )}
                  {msg && <span className="min-w-0 truncate">{msg}</span>}
                  <button
                    type="button"
                    aria-label={t('notion.chat.removeDoc', { label: r.label || r.input })}
                    disabled={disabled}
                    className="rounded-control p-0.5 text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                    onClick={() => onChange(rows.filter((_, j) => j !== i))}
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
}
