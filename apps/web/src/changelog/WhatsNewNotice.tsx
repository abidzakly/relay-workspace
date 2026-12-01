import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';
import { SPRING } from '@/lib/motion/presets';
import { useUiStore } from '@/store/ui';
import { useReducedMotion } from '@/workspace/useMedia';
import { releases } from './releases';
import { useWhatsNew, useWhatsNewInit } from './useWhatsNew';

/**
 * After an update: one calm line at the bottom left, "Relay updated to v0.8.0", with the release's headline and a
 * link to its notes. Dismissing it, or reading the changelog, marks the notes read. Never shown on the changelog itself.
 */
export function WhatsNewNotice() {
  useWhatsNewInit();
  const { t } = useTranslation();
  const lang = useUiStore((s) => s.lang);
  const { unseen, markSeen } = useWhatsNew();
  const { pathname } = useLocation();
  const reduced = useReducedMotion();
  const newest = unseen[0];
  const release = newest ? releases(lang).find((r) => r.version === newest) : undefined;
  const show = Boolean(release) && pathname !== '/changelog';

  return (
    <div className="pointer-events-none fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-3 z-40 w-[min(22rem,calc(100vw-1.5rem))] md:right-3 md:left-auto">
      <AnimatePresence>
        {show && release ? (
          <motion.section
            key={release.version}
            role="status"
            aria-label={t('changelog.notice.title', { version: release.version })}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 18, filter: 'blur(6px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: 12, filter: 'blur(4px)' }}
            transition={SPRING.settle}
            className="glass pointer-events-auto relative overflow-hidden rounded-[22px] p-4 pr-11 text-foreground [--glass-blur:var(--glass-blur-strong)]"
          >
            <p className="flex items-center gap-2 type-micro">
              <span aria-hidden className="size-1.5 rounded-full bg-emphasis" />
              {unseen.length > 1
                ? t('changelog.notice.titleMany', { count: unseen.length })
                : t('changelog.notice.title', { version: release.version })}
            </p>
            {release.headline ? (
              <p className="mt-1.5 type-accent text-xl leading-tight">
                {t('changelog.notice.body', { headline: release.headline })}
              </p>
            ) : null}
            <Link
              to={`/changelog#${release.version}`}
              className="arrow-link mt-3 text-xs font-medium underline-offset-4 hover:underline"
            >
              {t('changelog.notice.open')}
              <ArrowRight aria-hidden className="size-3.5" />
            </Link>
            <button
              type="button"
              onClick={markSeen}
              aria-label={t('changelog.notice.dismiss')}
              title={t('changelog.notice.dismiss')}
              className="absolute top-3 right-3 grid size-7 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground"
            >
              <X aria-hidden className="size-3.5" />
            </button>
          </motion.section>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
