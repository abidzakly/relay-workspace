import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { Trans, useTranslation } from 'react-i18next';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));

const cardOf = (key: string) =>
  document.querySelector<HTMLElement>(`[data-mr="${CSS.escape(key)}"]`);

/**
 * Inbox keyboard: `j`/`k` (or ↓/↑) walk the cards, Enter opens, `r` reviews, Space peeks, `?` shows the list. Off while typing, while a dialog is open, or while the drawer (`blocked`) is open.
 */
export function useInboxKeys({
  order,
  focusKey,
  setFocusKey,
  onPeek,
  blocked,
}: {
  order: readonly string[];
  focusKey: string | null;
  setFocusKey: (k: string) => void;
  onPeek: (k: string) => void;
  blocked: boolean;
}) {
  const [help, setHelp] = useState(false);
  // The handler reads the latest values without re-binding on every render.
  const live = useRef({ order, focusKey, setFocusKey, onPeek, blocked });
  live.current = { order, focusKey, setFocusKey, onPeek, blocked };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = live.current;
      if (s.blocked || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key === '?') {
        e.preventDefault();
        setHelp(true);
        return;
      }
      if (!s.order.length) return;
      const at = s.focusKey ? s.order.indexOf(s.focusKey) : -1;
      const move = (d: number) => {
        e.preventDefault();
        const next = s.order[Math.max(0, Math.min(s.order.length - 1, at < 0 ? 0 : at + d))]!;
        s.setFocusKey(next);
        cardOf(next)?.querySelector<HTMLElement>('[data-open]')?.focus({ preventScroll: true });
      };
      if (e.key === 'j' || e.key === 'ArrowDown') return move(1);
      if (e.key === 'k' || e.key === 'ArrowUp') return move(-1);
      if (!s.focusKey || at < 0) return;
      const card = cardOf(s.focusKey);
      const click = (sel: string) => {
        const el = card?.querySelector<HTMLElement>(sel);
        if (!el) return;
        e.preventDefault();
        el.click();
      };
      const onControl =
        e.target instanceof HTMLElement && !!e.target.closest('button, a:not([data-open])');
      if (e.key === 'Enter' && !onControl) click('[data-open]');
      else if (e.key === 'r') click('[data-review]');
      else if (e.key === ' ' && !onControl) {
        e.preventDefault();
        s.onPeek(s.focusKey);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return { help, setHelp };
}

const KEYS = [
  { keys: ['j', '↓'], label: 'next' },
  { keys: ['k', '↑'], label: 'prev' },
  { keys: ['Enter'], label: 'open' },
  { keys: ['Space'], label: 'peek' },
  { keys: ['r'], label: 'review' },
  { keys: ['?'], label: 'help' },
] as const;

function Kbd({ children }: { children?: React.ReactNode }) {
  return (
    <kbd className="inline-grid h-6 min-w-6 place-items-center rounded-md border border-border bg-muted px-1.5 font-mono text-xs shadow-[0_2px_0_var(--border)]">
      {children}
    </kbd>
  );
}

/** The card skins, each with a swatch drawn from the same classes as the cards. */
const SKIN_KEY = [
  ['marks', ''],
  ['hatch', 'ibx-skin-diag'],
  ['torn', 'ibx-key-torn'],
  ['scan', 'ibx-tone-plain ibx-key-scan'],
  ['grid', 'ibx-skin-grid border-dashed'],
  ['aged', 'ibx-skin-aged'],
  ['stamp', 'ibx-tone-ready ibx-key-stamp'],
] as const;

export function ShortcutSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('mrInbox.keys.title')}</DialogTitle>
          <DialogDescription>{t('mrInbox.keys.description')}</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">
          {KEYS.map((k) => (
            <div key={k.label} className="contents">
              <dt className="flex gap-1">
                {k.keys.map((x) => (
                  <Kbd key={x}>{x}</Kbd>
                ))}
              </dt>
              <dd>{t(`mrInbox.keys.${k.label}`)}</dd>
            </div>
          ))}
        </dl>
        <p className="type-micro mt-2 border-t border-hairline pt-3">
          {t('mrInbox.skin.key.title')}
        </p>
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">
          {SKIN_KEY.map(([k, cls]) => (
            <div key={k} className="contents">
              <dt
                aria-hidden
                className={cn(
                  'relative h-5 w-9 overflow-hidden rounded-[3px] border border-hairline bg-card',
                  cls,
                )}
              >
                {k === 'marks' && (
                  <svg viewBox="0 0 36 20" className="ibx-key-ink absolute inset-0 size-full">
                    <path d="M10 10C10 4 26 3 27 9C28 15 12 16 9 11" />
                  </svg>
                )}
              </dt>
              <dd>{t(`mrInbox.skin.key.${k}`)}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}

/** "Press ? for shortcuts", quiet, under the list. */
export function KeysHint({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="mx-auto hidden items-center gap-1.5 rounded-full px-3 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:inline-flex"
    >
      <Trans i18nKey="mrInbox.keys.hint" components={[<Kbd key="k" />]} />
    </button>
  );
}
