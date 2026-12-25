import type { StateCard } from '@relay/shared';
import { Crosshair, PencilLine } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TimeAgo } from '@/components/TimeAgo';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { readStartDraft } from '@/cockpit/startDraft';
import { cn } from '@/lib/utils';

/**
 * The Board's cards with a Start draft in this browser: a list to open one (its Start dialog comes back as it was left)
 * or jump to its tile, and a switch that shows only those cards on the Board.
 */
export function DraftsMenu({
  cards,
  draftIds,
  onlyDrafts,
  onOnlyDraftsChange,
  onOpen,
  onJump,
}: {
  cards: readonly StateCard[];
  draftIds: ReadonlySet<string>;
  onlyDrafts: boolean;
  onOnlyDraftsChange: (on: boolean) => void;
  /** Opens Start for the card. */
  onOpen: (cardId: string) => void;
  /** Scrolls to the card's tile. */
  onJump: (cardId: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const switchId = useId();

  // Newest draft first. Older drafts (instructions only) have no time and go last.
  const items = useMemo(
    () =>
      cards
        .filter((c) => draftIds.has(c.id))
        .map((card) => ({ card, at: readStartDraft(card.id)?.updatedAt || null }))
        .sort((a, b) => (b.at ?? 0) - (a.at ?? 0)),
    // Re-read when the panel opens: the times change as drafts are saved.
    [cards, draftIds, open],
  );

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (items.length === 0 && !onlyDrafts) return null;

  return (
    <div ref={box} className="relative">
      <Button
        variant="outline"
        aria-expanded={open}
        aria-controls={panelId}
        aria-pressed={onlyDrafts}
        title={t('cockpit.draft.menuHint')}
        className={cn(onlyDrafts && 'border-foreground bg-card')}
        onClick={() => setOpen((o) => !o)}
      >
        <PencilLine />
        {t('cockpit.draft.menu', { count: items.length })}
      </Button>
      {open && (
        <div
          id={panelId}
          className="absolute top-full left-0 z-40 mt-2 grid w-80 max-w-[calc(100vw-2rem)] gap-3 rounded-surface border border-hairline bg-popover p-3 text-popover-foreground shadow-float"
        >
          <label htmlFor={switchId} className="flex items-center gap-3 text-sm">
            <span className="flex-1">{t('cockpit.draft.onlyDrafts')}</span>
            <Switch id={switchId} checked={onlyDrafts} onCheckedChange={onOnlyDraftsChange} />
          </label>
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('cockpit.draft.empty')}</p>
          ) : (
            <ul className="-mx-1 grid max-h-80 gap-0.5 overflow-y-auto border-t border-hairline pt-2">
              {items.map(({ card, at }) => (
                <li key={card.id} className="flex items-start gap-1">
                  <button
                    type="button"
                    title={t('cockpit.draft.open')}
                    className="min-w-0 flex-1 rounded-control px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring"
                    onClick={() => {
                      setOpen(false);
                      onOpen(card.id);
                    }}
                  >
                    <span className="block text-sm leading-snug font-medium break-words">
                      {card.title}
                    </span>
                    <span className="block text-2xs text-muted-foreground">
                      {card.status ?? '—'}
                      {at !== null && (
                        <>
                          {' · '}
                          {t('cockpit.draft.savedAt')} <TimeAgo at={at} />
                        </>
                      )}
                    </span>
                  </button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="mt-1 h-7 px-1.5"
                    aria-label={t('cockpit.draft.jump')}
                    title={t('cockpit.draft.jump')}
                    onClick={() => {
                      setOpen(false);
                      onJump(card.id);
                    }}
                  >
                    <Crosshair className="size-3.5" aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
