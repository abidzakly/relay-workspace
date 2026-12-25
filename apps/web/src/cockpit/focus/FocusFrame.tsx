import { PanelsTopLeft, Rows3, type LucideIcon } from 'lucide-react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { useEffect, useId, useState, type ComponentProps, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { useCockpitLayout } from '@/store/cockpitLayout';
import { useUiStore } from '@/store/ui';
import { useReducedMotion } from '@/workspace/useMedia';
import { SessionRail } from './SessionRail';
import './focus.css';

export interface FocusTab {
  id: string;
  icon: LucideIcon;
  label: string;
}

/** The app nav's state before the Cockpit folded it, so unfolding gives back what the person had chosen. */
let navWas: boolean | null = null;

/** One fold for both side panels: the session rail and, in the Classic shell, the app nav beside it. */
function toggleFold() {
  const ui = useUiStore.getState();
  const { railOpen, setRailOpen } = useCockpitLayout.getState();
  const classic = ui.homeMode === 'classic';
  if (railOpen) {
    if (classic) {
      navWas = ui.sidebarCollapsed;
      ui.setSidebarCollapsed(true);
    }
    setRailOpen(false);
  } else {
    if (classic) ui.setSidebarCollapsed(navWas ?? false);
    navWas = null;
    setRailOpen(true);
  }
}

/**
 * The Focus Cockpit: edge to edge, a session rail on the left (a drawer on a phone), one slim header and the open
 * view filling the rest. The views inside are the same as in the Classic sheet.
 */
export function FocusFrame({
  frameRef,
  height,
  workspaceMenu,
  title,
  tabs,
  tab,
  onTab,
  rail,
  needsYou,
  scroll,
  children,
}: {
  frameRef: Ref<HTMLDivElement>;
  height: number | null;
  workspaceMenu: ReactNode;
  /** The open session's name and helper, when a session tab shows one. */
  title: ReactNode;
  tabs: readonly FocusTab[];
  tab: string;
  onTab: (id: string) => void;
  rail: Omit<ComponentProps<typeof SessionRail>, 'folded' | 'onFold'>;
  /** Sessions waiting for you: a badge on the phone's rail button. */
  needsYou: number;
  /** The view scrolls itself (a chat, a terminal); otherwise the frame scrolls it. */
  scroll: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const railOpen = useCockpitLayout((s) => s.railOpen);
  const setLayout = useCockpitLayout((s) => s.setLayout);
  // In the Classic app shell the frame steps over the page padding; in a Living Workspace panel it fills the panel.
  const bleed = useUiStore((s) => s.homeMode) === 'classic';
  const [drawer, setDrawer] = useState(false);
  const tabsGroup = useId();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '\\' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        toggleFold();
      }
      if (e.key === 'Escape') setDrawer(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const pick: typeof rail.onPick = (s) => {
    setDrawer(false);
    rail.onPick(s);
  };
  const openChat: typeof rail.onOpenChat = (s) => {
    setDrawer(false);
    rail.onOpenChat(s);
  };

  return (
    <div
      ref={frameRef}
      style={height ? { height } : undefined}
      className={cn(
        'ck-focus flex h-[calc(100dvh-4rem)] min-w-0 md:h-dvh',
        bleed && '-mx-4 -mt-6 -mb-28 md:-mx-10 md:-mt-10',
      )}
    >
      {/* The rail: folds to its figures on a desk; on a phone it is the drawer below. */}
      <motion.aside
        initial={false}
        animate={{ width: railOpen ? 256 : 64 }}
        transition={reduced ? { duration: 0 } : SPRING.settle}
        className="ck-rail shrink-0 overflow-hidden border-r border-hairline max-md:hidden"
      >
        <SessionRail {...rail} folded={!railOpen} onFold={toggleFold} />
      </motion.aside>

      {/* On body: the page sits in a stacking context under the phone's top bar. */}
      {createPortal(
        <AnimatePresence>
          {drawer && (
            <motion.div
              key="drawer"
              className="fixed inset-0 z-50 md:hidden"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduced ? 0 : 0.2 }}
            >
              <button
                type="button"
                aria-label={t('cockpit.focus.close')}
                className="absolute inset-0 bg-foreground/20 backdrop-blur-[2px]"
                onClick={() => setDrawer(false)}
              />
              <motion.aside
                role="dialog"
                aria-modal="true"
                aria-label={t('cockpit.focus.rail')}
                className="ck-rail ck-drawer absolute inset-y-0 left-0 w-[min(20rem,85vw)] border-r border-hairline pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
                initial={reduced ? false : { x: '-100%' }}
                animate={{ x: 0 }}
                exit={reduced ? { opacity: 0 } : { x: '-100%' }}
                transition={reduced ? { duration: 0 } : SPRING.settle}
                drag={reduced ? false : 'x'}
                dragConstraints={{ left: 0, right: 0 }}
                dragElastic={{ left: 0.6, right: 0 }}
                onDragEnd={(_, info) => {
                  if (info.offset.x < -80 || info.velocity.x < -400) setDrawer(false);
                }}
              >
                <SessionRail {...rail} onPick={pick} onOpenChat={openChat} />
              </motion.aside>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}

      <section className="ck-pane flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-hairline px-2 md:gap-3 md:px-4">
          <h1 className="sr-only">{t('cockpit.title')}</h1>
          <button
            type="button"
            onClick={() => setDrawer(true)}
            aria-label={t('cockpit.focus.open')}
            title={t('cockpit.focus.open')}
            className="relative grid size-9 shrink-0 place-items-center rounded-control text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:hidden"
          >
            <Rows3 className="size-4" aria-hidden />
            {needsYou > 0 && (
              <span className="absolute top-1 right-1 grid min-w-4 place-items-center rounded-full bg-emphasis px-1 text-micro font-semibold text-background">
                {needsYou}
              </span>
            )}
          </button>
          <span className="flex max-w-[45%] min-w-0 shrink max-md:flex-1 max-md:max-w-none">
            {workspaceMenu}
          </span>
          {/* The session's own name: on a phone the workspace pill already says it. */}
          <span className="flex min-w-0 flex-1 items-center gap-2 whitespace-nowrap max-md:hidden">
            {title}
          </span>
          {/* A chat has only the Agent view: a switch with one option is noise, so it shows from two up. */}
          {tabs.length > 1 && (
            <LayoutGroup id={tabsGroup}>
              <nav
                aria-label={t('cockpit.tabs.label')}
                className="flex shrink-0 items-center gap-0.5 rounded-full bg-muted p-0.5"
              >
                {tabs.map((x) => {
                  const on = tab === x.id;
                  return (
                    <button
                      key={x.id}
                      type="button"
                      onClick={() => onTab(x.id)}
                      aria-current={on ? 'page' : undefined}
                      aria-label={x.label}
                      title={x.label}
                      className={cn(
                        'relative flex h-8 items-center gap-1.5 rounded-full px-2 text-xs whitespace-nowrap sm:px-2.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        on
                          ? 'font-semibold text-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {on && (
                        <motion.span
                          layoutId="tab-pill"
                          aria-hidden
                          transition={reduced ? { duration: 0 } : SPRING.settle}
                          className="absolute inset-0 rounded-full bg-card shadow-rest"
                        />
                      )}
                      <x.icon className="relative size-3.5" aria-hidden />
                      <span className="relative max-2xl:sr-only">{x.label}</span>
                    </button>
                  );
                })}
              </nav>
            </LayoutGroup>
          )}
          <button
            type="button"
            onClick={() => setLayout('classic')}
            aria-label={t('cockpit.focus.toClassic')}
            title={t('cockpit.focus.toClassic')}
            className="grid size-8 shrink-0 place-items-center rounded-control text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-md:hidden"
          >
            <PanelsTopLeft className="size-4" aria-hidden />
          </button>
        </header>
        <div
          className={cn(
            'flex min-h-0 flex-1 flex-col',
            scroll ? 'overflow-hidden' : 'overflow-y-auto px-3 py-3 md:px-8 md:py-6',
          )}
        >
          {children}
        </div>
      </section>
    </div>
  );
}
