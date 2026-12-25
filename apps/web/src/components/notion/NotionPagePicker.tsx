import { Check, Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { NotionDocHit } from '@relay/shared';
import { Spinner } from '@/components/loading';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { describeError } from '@/lib/api';
import { useNotionSearch } from '@/lib/notionDocsApi';

/**
 * Searches the pages the Notion connection of Settings can see, by title. Empty search: the latest edited pages. A
 * picked page is handed to `onPick`; pages already in the list show as added.
 */
export function NotionPagePicker({
  picked,
  onPick,
  onClose,
  disabled,
}: {
  /** Page ids already in the list. */
  picked: readonly string[];
  onPick: (hit: NotionDocHit) => void;
  onClose: () => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setDebounced(q), 300);
    return () => clearTimeout(id);
  }, [q]);
  const search = useNotionSearch(debounced, true);
  const hits = search.data?.items ?? [];
  const where = (h: NotionDocHit) =>
    h.parent === 'database'
      ? t('notion.picker.parentDatabase')
      : h.parent === 'page'
        ? t('notion.picker.parentPage')
        : h.parent === 'workspace'
          ? t('notion.picker.parentWorkspace')
          : '';

  return (
    <div className="grid gap-2 rounded-surface border border-hairline p-2">
      <div className="flex items-center gap-1">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            autoFocus
            value={q}
            disabled={disabled}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                onClose();
              }
            }}
            placeholder={t('notion.picker.placeholder')}
            aria-label={t('notion.picker.title')}
            className="pl-8 text-sm text-foreground"
          />
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8 shrink-0"
          aria-label={t('notion.picker.close')}
          title={t('notion.picker.close')}
          onClick={onClose}
        >
          <X className="size-4" aria-hidden />
        </Button>
      </div>
      {search.error ? (
        <p className="text-xs text-destructive">{describeError(search.error)}</p>
      ) : search.isPending ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Spinner className="size-3.5" aria-hidden />
          {t('notion.picker.loading')}
        </p>
      ) : hits.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t('notion.picker.empty')}</p>
      ) : (
        <ul className="grid max-h-56 gap-0.5 overflow-y-auto" aria-label={t('notion.picker.title')}>
          {hits.map((h) => {
            const added = picked.includes(h.pageId);
            return (
              <li key={h.pageId}>
                <button
                  type="button"
                  disabled={disabled || added}
                  onClick={() => onPick(h)}
                  className="flex w-full items-center gap-2 rounded-control px-2 py-1 text-left text-sm hover:bg-accent/50 disabled:opacity-60"
                >
                  <span aria-hidden className="w-4 shrink-0 text-center">
                    {h.icon ?? '📄'}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-foreground">
                    {h.title || t('notion.docs.untitled')}
                  </span>
                  <span className="shrink-0 text-2xs text-muted-foreground">
                    {added ? (
                      <span className="flex items-center gap-1">
                        <Check className="size-3" aria-hidden />
                        {t('notion.picker.added')}
                      </span>
                    ) : (
                      where(h)
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
