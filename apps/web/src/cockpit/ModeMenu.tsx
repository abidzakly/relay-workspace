import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Kbd } from '@/components/ShortcutHelp';
import type { ComposerMode } from '@/lib/chatApi';
import { formatCombo, useBinding } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { MODE_WORDS, type ModeWord } from './modeCommand';
import { useModeOptions } from './ModeToggle';

const WORD_OF = Object.fromEntries(
  Object.entries(MODE_WORDS).map(([w, m]) => [m, w as ModeWord]),
) as Record<ComposerMode, ModeWord>;

/** The modes as a list: icon, name, its slash word and hint. Shared by the `/` list and the mode chip. */
function ModeList({
  id,
  modes,
  active,
  current,
  onHover,
  onPick,
  footer,
}: {
  id: string;
  modes: readonly ComposerMode[];
  active: number;
  current?: ComposerMode | undefined;
  onHover: (i: number) => void;
  onPick: (m: ComposerMode) => void;
  footer?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const options = useModeOptions();
  return (
    <div
      className="absolute bottom-full left-0 z-30 mb-2 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-sheet border border-hairline bg-popover/95 text-popover-foreground shadow-float backdrop-blur-md"
      onMouseDown={(e) => e.preventDefault()}
    >
      <div
        id={id}
        role="listbox"
        aria-label={t('cockpit.conversation.mode.slashList')}
        className="grid gap-px p-1"
      >
        {modes.map((m, i) => {
          const o = options.find((x) => x.value === m)!;
          return (
            <div
              key={m}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseEnter={() => onHover(i)}
              onClick={() => onPick(m)}
              className={cn(
                'flex min-w-0 cursor-pointer items-start gap-2.5 rounded-control px-2 py-1.5 text-sm',
                i === active ? 'bg-accent text-accent-foreground' : 'text-foreground',
              )}
            >
              <o.icon className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span className="grid min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                  <span className={cn(m === current && 'font-medium')}>{o.label}</span>
                  <span className="font-mono text-2xs text-muted-foreground">/{WORD_OF[m]}</span>
                </span>
                <span className="truncate text-xs text-muted-foreground">{o.hint}</span>
              </span>
            </div>
          );
        })}
      </div>
      {footer && (
        <div className="flex items-center gap-3 border-t border-hairline bg-muted/40 px-2.5 py-1.5 text-2xs text-muted-foreground">
          {footer}
        </div>
      )}
    </div>
  );
}

/**
 * The list a `/` at the start of the box opens: the mode words that still match what was typed. The keys come from
 * the field (`slashKeys`), so the caret stays in the box.
 */
export function SlashModeList({
  words,
  active,
  onHover,
  onPick,
  listId,
}: {
  words: readonly ModeWord[];
  active: number;
  onHover: (i: number) => void;
  onPick: (w: ModeWord) => void;
  listId: string;
}) {
  const { t } = useTranslation();
  return (
    <ModeList
      id={listId}
      modes={words.map((w) => MODE_WORDS[w])}
      active={active}
      onHover={onHover}
      onPick={(m) => onPick(WORD_OF[m])}
      footer={
        <>
          <span className="inline-flex items-center gap-1">
            <Kbd>↵</Kbd>
            {t('cockpit.conversation.mode.slashPick')}
          </span>
          <span className="ml-auto inline-flex items-center gap-1">
            <Kbd>Esc</Kbd>
            {t('cockpit.conversation.mode.slashKeep')}
          </span>
        </>
      }
    />
  );
}

/** The `/` list's keys, handled while it is open. True when the key was used. */
export function slashKeys(
  e: globalThis.KeyboardEvent,
  count: number,
  active: number,
  setActive: (i: number) => void,
  pick: (i: number) => void,
  dismiss: () => void,
): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    setActive((active + (e.key === 'ArrowDown' ? 1 : count - 1)) % count);
    return true;
  }
  if ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Tab' && !e.shiftKey)) {
    e.preventDefault();
    pick(active);
    return true;
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    dismiss();
    return true;
  }
  return false;
}

/**
 * The session's mode in the composer's button row, once the mode toggle has left it (the chat started). It flashes
 * when the mode changes (Shift+Tab, a slash word, the header) and opens the four modes on click.
 */
export function ModeChip({
  mode,
  onChange,
}: {
  mode: ComposerMode;
  onChange: (m: ComposerMode) => void;
}) {
  const { t } = useTranslation();
  const options = useModeOptions();
  const keys = formatCombo(useBinding('cycleComposerMode'));
  const current = options.find((o) => o.value === mode) ?? options[0]!;
  const modes = options.map((o) => o.value);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  const toggle = () => {
    setActive(Math.max(0, modes.indexOf(mode)));
    setOpen((o) => !o);
  };
  const pick = (m: ComposerMode) => {
    setOpen(false);
    onChange(m);
    button.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!open) {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        toggle();
      }
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : modes.length - 1)) % modes.length);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pick(modes[active]!);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === 'Tab') setOpen(false);
  };

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        aria-label={t('cockpit.conversation.mode.chipTitle', { name: current.label, keys })}
        title={t('cockpit.conversation.mode.chipTitle', { name: current.label, keys })}
        onClick={toggle}
        onKeyDown={onKeyDown}
        className="flex items-center gap-1 rounded-xl px-2 py-1 text-xs whitespace-nowrap text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <span key={mode} className="ck-mode-flash flex items-center gap-1.5 rounded-lg">
          <current.icon className="size-3.5" aria-hidden />
          <span className="@max-lg/composer:sr-only">{current.label}</span>
        </span>
        <ChevronDown className="size-3 opacity-60" aria-hidden />
      </button>
      {open && (
        <ModeList
          id={listId}
          modes={modes}
          active={active}
          current={mode}
          onHover={setActive}
          onPick={pick}
        />
      )}
    </div>
  );
}
