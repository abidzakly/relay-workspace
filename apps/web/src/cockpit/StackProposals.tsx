import { Check, Sparkles, Undo2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Trans, useTranslation } from 'react-i18next';
import type { StackSuggestLink } from '@relay/shared';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';

const EASE = [0.16, 1, 0.3, 1] as const;

const CONFIDENCE_TONE: Record<StackSuggestLink['confidence'], string> = {
  high: 'border-moss/50 text-foreground',
  medium: 'border-hairline text-foreground',
  low: 'border-dashed border-hairline text-muted-foreground',
};

/**
 * What "Analyze order with AI" proposed and not yet applied: each link with its reason, applied one by one or all at
 * once. Applying is undoable until the next change of plan. Pointing at a link lights its two cards in the map.
 */
export function StackProposals({
  pending,
  summary,
  empty,
  unread,
  applied,
  error,
  titleOf,
  onApply,
  onDismiss,
  onApplyAll,
  onDismissAll,
  onUndo,
  onHover,
}: {
  pending: readonly StackSuggestLink[];
  summary: string | null;
  /** The AI ran and found no links. */
  empty: boolean;
  unread: readonly string[];
  /** Links applied by the last Apply (all); null = nothing to undo. */
  applied: number | null;
  error: string | null;
  titleOf: (id: string) => string;
  onApply: (l: StackSuggestLink) => void;
  onDismiss: (l: StackSuggestLink) => void;
  onApplyAll: () => void;
  onDismissAll: () => void;
  onUndo: () => void;
  onHover: (l: StackSuggestLink | null) => void;
}) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const enter = reduced ? false : { opacity: 0, y: 6 };
  const leave = reduced ? { opacity: 0 } : { opacity: 0, height: 0, marginTop: 0 };

  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    );
  }
  if (pending.length === 0 && !empty && applied === null && unread.length === 0) return null;

  return (
    <div className="grid gap-2" aria-live="polite">
      {pending.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Sparkles className="size-4 text-river-ink" aria-hidden />
          <span className="text-sm font-medium">
            {t('cockpit.bulkStart.ai.found', { count: pending.length })}
          </span>
          <span className="ml-auto flex gap-1.5">
            <Button size="sm" onClick={onApplyAll}>
              <Check />
              {t('cockpit.bulkStart.ai.applyAll')}
            </Button>
            <Button size="sm" variant="ghost" onClick={onDismissAll}>
              {t('cockpit.bulkStart.ai.dismissAll')}
            </Button>
          </span>
        </div>
      )}
      {empty && pending.length === 0 && applied === null && (
        <p className="flex items-center gap-2 text-sm">
          <Sparkles className="size-4 text-river-ink" aria-hidden />
          <span className="font-medium">{t('cockpit.bulkStart.ai.none')}</span>
        </p>
      )}
      {summary && (pending.length > 0 || empty) && (
        <p className="max-w-[70ch] text-sm text-muted-foreground">{summary}</p>
      )}
      <ul className="grid">
        <AnimatePresence initial={false}>
          {pending.map((l) => (
            <motion.li
              key={`${l.cardId}>${l.afterCardId}`}
              layout={!reduced}
              initial={enter}
              animate={{ opacity: 1, y: 0, height: 'auto' }}
              exit={leave}
              transition={{ duration: 0.24, ease: EASE }}
              onMouseEnter={() => onHover(l)}
              onMouseLeave={() => onHover(null)}
              onFocus={() => onHover(l)}
              onBlur={() => onHover(null)}
              className="overflow-hidden"
            >
              <div className="mt-1.5 flex items-start gap-3 rounded-surface border border-hairline px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm">
                    <Trans
                      i18nKey="cockpit.bulkStart.ai.link"
                      values={{ child: titleOf(l.cardId), parent: titleOf(l.afterCardId) }}
                      components={[
                        <span key="c" className="font-medium" />,
                        <span key="p" className="font-medium" />,
                      ]}
                    />
                    <span
                      className={cn(
                        'ml-2 inline-block rounded-surface border px-1.5 align-[1px] text-[0.7rem] leading-4',
                        CONFIDENCE_TONE[l.confidence],
                      )}
                    >
                      {t(`cockpit.bulkStart.ai.${l.confidence}`)}
                    </span>
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{l.reason}</p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    aria-label={t('cockpit.bulkStart.ai.apply')}
                    title={t('cockpit.bulkStart.ai.apply')}
                    onClick={() => onApply(l)}
                  >
                    <Check />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    aria-label={t('cockpit.bulkStart.ai.dismiss')}
                    title={t('cockpit.bulkStart.ai.dismiss')}
                    onClick={() => onDismiss(l)}
                  >
                    <X />
                  </Button>
                </div>
              </div>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      {applied !== null && (
        <motion.div
          initial={reduced ? false : { opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: EASE }}
          className="flex items-center gap-3 rounded-surface border border-hairline bg-muted/40 px-3 py-1.5 text-sm"
        >
          <Check className="size-4 text-success" aria-hidden />
          {t('cockpit.bulkStart.ai.applied', { count: applied })}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={onUndo}>
            <Undo2 />
            {t('cockpit.bulkStart.ai.undo')}
          </Button>
        </motion.div>
      )}
      {unread.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t('cockpit.bulkStart.ai.unread', { titles: unread.map(titleOf).join(', ') })}
        </p>
      )}
    </div>
  );
}
