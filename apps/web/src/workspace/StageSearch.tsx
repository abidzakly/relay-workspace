import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { navLabel } from '@/i18n/labels';
import { cn } from '@/lib/utils';
import { STAGE, useStageStore } from './crystal/stage';
import { pickInfo, type PickId } from './registry';

const TYPING = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), .xterm';
const dialogOpen = () => document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;

/** Lower is better; null = no match. Prefix, then a word's prefix, then anywhere, then the letters in order. */
function rank(query: string, names: string[]): number | null {
  let best: number | null = null;
  for (const raw of names) {
    const name = raw.toLowerCase();
    let r: number | null = null;
    if (name.startsWith(query)) r = 0;
    else if (name.split(/[\s/·-]+/).some((w) => w.startsWith(query))) r = 1;
    else if (name.includes(query)) r = 2;
    else {
      let i = 0;
      for (const ch of name) if (ch === query[i]) i++;
      if (i === query.length) r = 3;
    }
    if (r !== null && (best === null || r < best)) best = r;
  }
  return best;
}

/**
 * Type anywhere in the world to find a page: the field above the dock catches the first key, the stage turns live to
 * the best match, ←/→ (or ↑/↓) step through the matches, Enter opens the one in the centre, Esc clears.
 */
export function StageSearch({ onOpen }: { onOpen: (id: PickId) => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const items = useMemo(
    () =>
      STAGE.map((id) => {
        const info = pickInfo(id);
        return {
          id,
          name: navLabel(t, info.route, info.label),
          names: [navLabel(t, info.route, info.label), info.label, info.route],
        };
      }),
    [t],
  );

  const q = query.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!q) return [];
    return items
      .map((it, order) => ({ it, order, r: rank(q, it.names) }))
      .filter((m): m is typeof m & { r: number } => m.r !== null)
      .sort((a, b) => a.r - b.r || a.order - b.order)
      .map((m) => m.it);
  }, [items, q]);

  // The stage follows the search.
  const current = matches[Math.min(at, matches.length - 1)];
  useEffect(() => {
    if (current) useStageStore.getState().setCentre(current.id, { chosen: true });
  }, [current]);

  // Type anywhere: a printable key outside any field starts the search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.length !== 1 || !/\S/.test(e.key)) return;
      const el = document.activeElement;
      if (el === input.current) return;
      if (
        (e.target instanceof Element && e.target.closest(TYPING)) ||
        el?.closest(TYPING) ||
        dialogOpen()
      )
        return;
      // The world's own keys stay theirs: zoom, reset, help, Shift+F full screen.
      if ('0+=-?'.includes(e.key) || (e.shiftKey && e.key === 'F')) return;
      // Letters belong to the search here, not to the app's single-key shortcuts (r, t, g …).
      e.preventDefault();
      e.stopImmediatePropagation();
      setQuery((s) => s + e.key);
      setAt(0);
      input.current?.focus();
    };
    // Capture on window: runs before the app's shortcut listener on document.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const clear = () => {
    setQuery('');
    setAt(0);
    input.current?.blur();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (step && matches.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      setAt((i) => (i + step + matches.length) % matches.length);
    } else if (step && !q) {
      // Empty field: the arrows still turn the stage.
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') useStageStore.getState().step(step);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const id = current?.id ?? useStageStore.getState().centre();
      clear();
      onOpen(id);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      clear();
    }
  };

  const shown = matches.slice(0, 4).map((m) => m.name);
  const status = !q
    ? t('shell.workspace.hint')
    : matches.length === 0
      ? t('shell.workspace.search.none', { query: query.trim() })
      : t('shell.workspace.search.matches', {
          count: matches.length,
          names: shown.join(', ') + (matches.length > shown.length ? '…' : ''),
        });

  return (
    <div className="flex w-full max-w-sm flex-col items-center gap-1">
      <label
        className={cn(
          'flex w-full items-center gap-2 rounded-full glass px-3 py-1.5 transition-opacity',
          !q && 'opacity-70 focus-within:opacity-100 hover:opacity-100',
        )}
      >
        <Search
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground"
          strokeWidth={1.75}
        />
        <input
          ref={input}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setAt(0);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => {
            if (!query.trim()) setQuery('');
          }}
          aria-label={t('shell.workspace.search.label')}
          placeholder={t('shell.workspace.search.placeholder')}
          className="w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          autoComplete="off"
          spellCheck={false}
        />
        {q && (
          <span className="hidden shrink-0 text-micro text-muted-foreground md:inline">
            {t('shell.workspace.search.keys')}
          </span>
        )}
      </label>
      <p aria-live="polite" className="max-w-full truncate px-2 text-xs text-muted-foreground">
        {status}
      </p>
    </div>
  );
}
