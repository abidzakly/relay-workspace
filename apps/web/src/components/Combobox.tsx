import { AnimatePresence, motion } from 'motion/react';
import { Check, ChevronDown } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { fold } from './Dropdown';

/**
 * A text field with a themed suggestion list, for values a user may type freely but usually picks (Hermes model ids,
 * provider ids). It replaces `<input list>` + `<datalist>`, whose popup is the browser's own. The menu looks and
 * behaves like `Dropdown`'s: portalled to `<body>`, under the field (above it when there is no room), following scroll
 * and resize, ignored by dialogs (`data-floating-menu`). Focus stays in the field; arrows move the highlight
 * (`aria-activedescendant`), Enter picks it or keeps what was typed, Esc closes. Long lists show the first
 * {@link LIMIT} matches, so typing narrows them.
 */

export interface ComboboxOption {
  value: string;
  /** Shown instead of the value. */
  label?: string;
  hint?: string;
}

const LIMIT = 100;

export function Combobox({
  value,
  onChange,
  onCommit,
  options,
  placeholder,
  label,
  className,
  inputClassName,
  disabled,
  hideEmpty = false,
  autoComplete = 'off',
  search = false,
}: {
  value: string;
  /** Every keystroke and every pick. */
  onChange: (text: string) => void;
  /** A pick, Enter, or leaving the field: the moment to save. */
  onCommit?: (text: string) => void;
  options: ComboboxOption[];
  placeholder?: string;
  /** Accessible name. */
  label: string;
  className?: string;
  inputClassName?: string;
  disabled?: boolean;
  /** No menu at all while nothing matches (suggestions only, not a list to pick from). */
  hideEmpty?: boolean;
  /** The input's `autocomplete`. Chrome may ignore it on a field it takes for an e-mail: see `search`. */
  autoComplete?: string;
  /**
   * A search box (`type="search"`): Chrome never lays its address / e-mail autofill over one, whatever the field's
   * label says. Its own clear button is hidden.
   */
  search?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState(false);
  // Filter only once the user types after opening, so reopening on a picked value lists everything.
  const [typed, setTyped] = useState(false);
  const [active, setActive] = useState(-1);
  const [up, setUp] = useState(false);
  const [pos, setPos] = useState<CSSProperties>({});
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  // The text last handed to onCommit: Enter and then leaving the field save once.
  const committed = useRef(value);
  const commit = (text: string) => {
    if (text === committed.current) return;
    committed.current = text;
    onCommit?.(text);
  };

  const matches = useMemo(() => {
    if (!typed || !value.trim()) return options;
    const words = fold(value).split(/\s+/).filter(Boolean);
    return options.filter((o) => {
      const hay = fold(`${o.value} ${o.label ?? ''} ${o.hint ?? ''}`);
      return words.every((w) => hay.includes(w));
    });
  }, [options, typed, value]);
  const rows = matches.slice(0, LIMIT);

  const place = useCallback(() => {
    const rect = wrap.current?.getBoundingClientRect();
    if (!rect) return;
    const isUp = window.innerHeight - rect.bottom < 300 && rect.top > 300;
    setUp(isUp);
    setPos({
      ...(isUp ? { bottom: window.innerHeight - rect.top + 8 } : { top: rect.bottom + 8 }),
      left: Math.max(8, rect.left),
      minWidth: rect.width,
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, place]);

  // Keep the highlighted row in view while arrowing through a long list.
  useEffect(() => {
    if (open && active >= 0)
      menu.current?.querySelector(`#${CSS.escape(`${id}-opt-${active}`)}`)?.scrollIntoView({
        block: 'nearest',
      });
  }, [active, id, open]);

  const openMenu = () => {
    if (disabled || open) return;
    committed.current = value;
    setTyped(false);
    setActive(options.findIndex((o) => o.value === value));
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    setTyped(false);
  };
  const pick = (v: string) => {
    onChange(v);
    commit(v);
    close();
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return openMenu();
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      setActive((a) => Math.min(rows.length - 1, Math.max(0, a + dir)));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const row = open && active >= 0 ? rows[active] : undefined;
      if (row) pick(row.value);
      else {
        commit(value);
        close();
      }
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') close();
  };

  return (
    <div ref={wrap} className={cn('relative', className)}>
      <input
        ref={input}
        type={search ? 'search' : 'text'}
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${id}-opt-${active}` : undefined}
        autoComplete={autoComplete}
        data-1p-ignore=""
        data-lpignore="true"
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onFocus={openMenu}
        onClick={openMenu}
        onChange={(e) => {
          onChange(e.target.value);
          setTyped(true);
          setActive(-1);
          if (!open) setOpen(true);
        }}
        onKeyDown={onKey}
        onBlur={() => {
          close();
          commit(value);
        }}
        className={cn(
          'flex h-9 w-full min-w-0 rounded-control border border-input bg-card/60 py-1 pr-8 pl-3 text-sm transition-colors outline-none placeholder:text-muted-foreground hover:border-foreground/60 focus-visible:border-foreground focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
          open && 'border-foreground bg-card',
          search && '[&::-webkit-search-cancel-button]:appearance-none',
          inputClassName,
        )}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        disabled={disabled}
        // Keeps focus in the field, so opening from here does not blur (and commit) it.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (open) close();
          else {
            input.current?.focus();
            openMenu();
          }
        }}
        className="absolute inset-y-0 right-0 flex w-8 items-center justify-center text-muted-foreground hover:text-foreground disabled:pointer-events-none"
      >
        <ChevronDown
          className={cn(
            'size-4 transition-transform duration-300 ease-[var(--ease-editorial)]',
            open && 'rotate-180',
          )}
        />
      </button>
      {createPortal(
        <AnimatePresence>
          {open && !(hideEmpty && rows.length === 0) && (
            <motion.div
              ref={menu}
              data-floating-menu=""
              style={pos}
              initial={{ opacity: 0, y: up ? 6 : -6, filter: 'blur(6px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              exit={{ opacity: 0, y: up ? 4 : -4, filter: 'blur(4px)' }}
              transition={SPRING.settle}
              className="pointer-events-auto fixed z-[70] grid max-h-80 max-w-[calc(100vw-1rem)] min-w-56 overflow-hidden rounded-surface border border-hairline bg-popover/95 shadow-float backdrop-blur-md"
            >
              <ul
                id={`${id}-list`}
                role="listbox"
                aria-label={label}
                className="overflow-y-auto p-1"
              >
                {rows.map((r, i) => {
                  const selected = r.value === value;
                  const hot = i === active;
                  return (
                    <li
                      key={r.value}
                      id={`${id}-opt-${i}`}
                      role="option"
                      aria-selected={selected}
                      onMouseEnter={() => setActive(i)}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pick(r.value)}
                      className={cn(
                        'relative flex cursor-pointer items-center gap-2.5 rounded-control px-3 py-2 text-sm transition-colors duration-150',
                        hot && 'bg-foreground text-background',
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          'size-1.5 shrink-0 rounded-full bg-current transition-transform duration-200',
                          selected ? 'scale-100' : 'scale-0',
                        )}
                      />
                      <span className="min-w-0 flex-1 truncate">{r.label ?? r.value}</span>
                      {r.hint && (
                        <span
                          className={cn(
                            'max-w-48 shrink-0 truncate text-xs',
                            hot ? 'text-background/70' : 'text-muted-foreground',
                          )}
                        >
                          {r.hint}
                        </span>
                      )}
                      {selected && <Check aria-hidden className="size-3.5 shrink-0" />}
                    </li>
                  );
                })}
                {rows.length === 0 && (
                  <li className="px-3 py-2 text-sm text-muted-foreground">
                    {t('shell.combobox.none')}
                  </li>
                )}
                {matches.length > rows.length && (
                  <li className="px-3 py-2 text-xs text-muted-foreground">
                    {t('shell.combobox.more', { shown: rows.length, count: matches.length })}
                  </li>
                )}
              </ul>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  );
}
