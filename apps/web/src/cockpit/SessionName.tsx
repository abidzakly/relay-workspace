import { AnimatePresence, motion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import type { CockpitSession } from '@relay/shared';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';

/** A session still on its `draft` name: the start of its first message, shown while AI names it. */
export const isNaming = (s: Pick<CockpitSession, 'chat' | 'titleSource'>): boolean =>
  (s.chat ? s.chat.titleSource : s.titleSource) === 'draft';

/**
 * A chat's or session's name. While AI is still naming it, the draft name shimmers. When the name changes (the AI
 * name arrives), the old one blurs up and away as the new one rises in, on the same spring as the toasts. The names
 * share one grid cell, so the row keeps its size and the text still truncates.
 */
export function SessionName({
  title,
  naming,
  className,
}: {
  title: string;
  naming: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <span className={cn('grid min-w-0', className)}>
      <AnimatePresence initial={false}>
        <motion.span
          key={title}
          initial={{ opacity: 0, y: 6, filter: 'blur(4px)' }}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          exit={{ opacity: 0, y: -4, filter: 'blur(3px)' }}
          transition={SPRING.settle}
          className={cn('min-w-0 truncate [grid-area:1/1]', naming && 'session-name-shimmer')}
          title={naming ? t('cockpit.chats.naming') : undefined}
        >
          {title}
          {naming && <span className="sr-only"> ({t('cockpit.chats.naming')})</span>}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
