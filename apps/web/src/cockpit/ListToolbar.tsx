import { Info, Search, SlidersHorizontal, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Spinner } from '@/components/loading';
import { Switch } from '@/components/ui/switch';
import { describeError } from '@/lib/api';
import { FADE_RISE } from '@/lib/motion/patterns';
import { cn } from '@/lib/utils';
import {
  activeCount,
  GROUPINGS,
  SHIP_FILTERS,
  SORT_KEYS,
  STATUS_FILTERS,
  type ListQuery,
} from './listQuery';
import { useListQuery, useListQueryStore, type ListQueryKey } from './listQueryStore';

export interface PlaceOption {
  value: string;
  label: string;
}

/** Where the message search stands, from `useSessionSearch`. */
export interface MessageSearchState {
  loading: boolean;
  partial: boolean;
  error: Error | null;
}

const PANEL_WIDTH = 288;

/**
 * The bar over a session list: a search field and one button for the filters (status, PR, kind, project or
 * workspace), the sort, the grouping and "search messages". A dot on the button says something is set.
 */
export function ListToolbar({
  queryKey,
  places,
  kinds,
  ship = true,
  grouping = true,
  search,
  className,
}: {
  queryKey: ListQueryKey;
  /** Projects and workspaces to filter by. */
  places: readonly PlaceOption[];
  /** Session kinds present in the list. */
  kinds: readonly string[];
  /** Offer the PR filter (lists with chats). */
  ship?: boolean;
  /** Offer the grouping switch (lists with groups). */
  grouping?: boolean;
  search?: MessageSearchState;
  className?: string;
}) {
  const { t } = useTranslation();
  const q = useListQuery(queryKey);
  const set = useListQueryStore((s) => s.set);
  const reset = useListQueryStore((s) => s.reset);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const n = activeCount(q);

  return (
    <div className={cn('grid gap-1', className)}>
      <div className="flex items-center gap-1">
        <label className="relative flex min-w-0 flex-1 items-center">
          <span className="sr-only">{t('cockpit.listQuery.search')}</span>
          <Search
            className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground"
            aria-hidden
          />
          <input
            ref={field}
            type="search"
            value={q.text}
            onChange={(e) => set(queryKey, { text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && q.text) {
                e.preventDefault();
                e.stopPropagation();
                set(queryKey, { text: '' });
              }
            }}
            placeholder={
              q.messages
                ? t('cockpit.listQuery.placeholderMessages')
                : t('cockpit.listQuery.placeholder')
            }
            className="h-7 w-full min-w-0 rounded-control border border-hairline bg-card/50 pr-7 pl-7 text-xs text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          {search?.loading ? (
            <Spinner
              className="absolute right-2 size-3.5"
              aria-label={t('cockpit.listQuery.searching')}
            />
          ) : (
            q.text && (
              <button
                type="button"
                onClick={() => {
                  set(queryKey, { text: '' });
                  field.current?.focus();
                }}
                aria-label={t('cockpit.listQuery.clear')}
                title={t('cockpit.listQuery.clear')}
                className="absolute right-1 grid size-5 place-items-center rounded-control text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <X className="size-3" aria-hidden />
              </button>
            )
          )}
        </label>
        <button
          ref={button}
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={
            n > 0
              ? t('cockpit.listQuery.optionsActive', { count: n })
              : t('cockpit.listQuery.options')
          }
          title={t('cockpit.listQuery.options')}
          className={cn(
            'relative grid size-7 shrink-0 place-items-center rounded-control transition-colors hover:bg-card/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            n > 0 || open ? 'text-foreground' : 'text-muted-foreground',
          )}
        >
          <SlidersHorizontal className="size-3.5" aria-hidden />
          {n > 0 && (
            <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-primary" />
          )}
        </button>
      </div>
      {search?.error && (
        <p className="px-1 text-2xs text-destructive">{describeError(search.error)}</p>
      )}
      {search?.partial && !search.error && (
        <p className="px-1 text-2xs text-muted-foreground">{t('cockpit.listQuery.partial')}</p>
      )}
      <OptionsPanel
        open={open}
        anchor={button}
        onClose={() => setOpen(false)}
        q={q}
        onChange={(patch) => set(queryKey, patch)}
        onReset={() => reset(queryKey)}
        places={places}
        kinds={kinds}
        ship={ship}
        grouping={grouping}
      />
    </div>
  );
}

function toggle<T>(list: readonly T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

function OptionsPanel({
  open,
  anchor,
  onClose,
  q,
  onChange,
  onReset,
  places,
  kinds,
  ship,
  grouping,
}: {
  open: boolean;
  anchor: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  q: ListQuery;
  onChange: (patch: Partial<ListQuery>) => void;
  onReset: () => void;
  places: readonly PlaceOption[];
  kinds: readonly string[];
  ship: boolean;
  grouping: boolean;
}) {
  const { t } = useTranslation();
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number } | null>(null);
  const titleId = useId();
  const msgId = useId();

  useLayoutEffect(() => {
    if (!open || !anchor.current) {
      setPos(null);
      return;
    }
    const r = anchor.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.right - PANEL_WIDTH, window.innerWidth - PANEL_WIDTH - 8));
    // Open upwards when the button sits low (the bubble on a short window).
    setPos(
      r.bottom > window.innerHeight * 0.6
        ? { bottom: window.innerHeight - r.top + 4, left }
        : { top: r.bottom + 4, left },
    );
  }, [open, anchor]);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      const target = e.target as Node;
      if (!panel.current?.contains(target) && !anchor.current?.contains(target)) onClose();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      onClose();
      anchor.current?.focus();
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open, onClose, anchor]);

  return createPortal(
    <AnimatePresence>
      {open && pos && (
        <motion.div
          ref={panel}
          role="dialog"
          aria-labelledby={titleId}
          data-floating-menu=""
          variants={FADE_RISE}
          initial="hidden"
          animate="shown"
          exit="gone"
          style={{ ...pos, width: PANEL_WIDTH }}
          className="fixed z-[60] grid max-h-[min(32rem,calc(100dvh-2rem))] gap-3 overflow-y-auto rounded-sheet border border-hairline bg-popover p-3 shadow-float"
        >
          <div className="flex items-center gap-2">
            <h3 id={titleId} className="min-w-0 flex-1 text-xs font-semibold">
              {t('cockpit.listQuery.options')}
            </h3>
            {activeCount(q) > 0 && (
              <button
                type="button"
                onClick={onReset}
                className="rounded-control px-1.5 text-2xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {t('cockpit.listQuery.reset')}
              </button>
            )}
          </div>

          <Section title={t('cockpit.listQuery.sort')}>
            <div
              role="radiogroup"
              aria-label={t('cockpit.listQuery.sort')}
              className="flex flex-wrap gap-1"
            >
              {SORT_KEYS.map((k) => (
                <Chip
                  key={k}
                  radio
                  on={q.sort === k}
                  onClick={() => onChange({ sort: k })}
                  label={t(`cockpit.listQuery.sorts.${k}`)}
                />
              ))}
            </div>
          </Section>

          <Section title={t('cockpit.listQuery.status')}>
            <Chips>
              {STATUS_FILTERS.map((f) => (
                <Chip
                  key={f}
                  on={q.status.includes(f)}
                  onClick={() => onChange({ status: toggle(q.status, f) })}
                  label={t(`cockpit.listQuery.statuses.${f}`)}
                />
              ))}
            </Chips>
          </Section>

          {ship && (
            <Section title={t('cockpit.listQuery.ship')}>
              <Chips>
                {SHIP_FILTERS.map((f) => (
                  <Chip
                    key={f}
                    on={q.ship.includes(f)}
                    onClick={() => onChange({ ship: toggle(q.ship, f) })}
                    label={t(`cockpit.listQuery.ships.${f}`)}
                  />
                ))}
              </Chips>
            </Section>
          )}

          {kinds.length > 1 && (
            <Section title={t('cockpit.listQuery.kind')}>
              <Chips>
                {kinds.map((k) => (
                  <Chip
                    key={k}
                    on={q.kind.includes(k)}
                    onClick={() => onChange({ kind: toggle(q.kind, k) })}
                    label={t(`cockpit.kind.${k}`, { defaultValue: k })}
                  />
                ))}
              </Chips>
            </Section>
          )}

          {places.length > 1 && (
            <Section title={t('cockpit.listQuery.place')}>
              <Chips>
                {places.map((p) => (
                  <Chip
                    key={p.value}
                    on={q.place.includes(p.value)}
                    onClick={() => onChange({ place: toggle(q.place, p.value) })}
                    label={p.label}
                  />
                ))}
              </Chips>
            </Section>
          )}

          {grouping && (
            <Section title={t('cockpit.listQuery.grouping')}>
              <div
                role="radiogroup"
                aria-label={t('cockpit.listQuery.grouping')}
                className="grid gap-1"
              >
                {GROUPINGS.map((g) => (
                  <Chip
                    key={g}
                    radio
                    wide
                    on={q.grouping === g}
                    onClick={() => onChange({ grouping: g })}
                    label={t(`cockpit.listQuery.groupings.${g}`)}
                  />
                ))}
              </div>
            </Section>
          )}

          <div className="grid gap-1 border-t border-hairline pt-3">
            <div className="flex items-center gap-2">
              <label htmlFor={msgId} className="min-w-0 flex-1 text-xs font-medium">
                {t('cockpit.listQuery.messages')}
              </label>
              <Switch
                id={msgId}
                checked={q.messages}
                onCheckedChange={(v) => onChange({ messages: v })}
              />
            </div>
            <p className="flex gap-1.5 text-2xs text-muted-foreground">
              <Info className="mt-px size-3 shrink-0" aria-hidden />
              {t('cockpit.listQuery.messagesHint')}
            </p>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <p className="text-2xs font-medium text-muted-foreground">{title}</p>
      {children}
    </div>
  );
}

function Chips({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-1">{children}</div>;
}

function Chip({
  label,
  on,
  onClick,
  radio = false,
  wide = false,
}: {
  label: string;
  on: boolean;
  onClick: () => void;
  radio?: boolean;
  wide?: boolean;
}) {
  return (
    <button
      type="button"
      role={radio ? 'radio' : 'checkbox'}
      aria-checked={on}
      onClick={onClick}
      className={cn(
        'max-w-full truncate rounded-control border px-2 py-1 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        wide && 'text-left',
        on
          ? 'border-primary/40 bg-primary/10 text-foreground'
          : 'border-hairline text-muted-foreground hover:bg-card/70 hover:text-foreground',
      )}
    >
      {label}
    </button>
  );
}
