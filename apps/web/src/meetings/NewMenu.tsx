import { AnimatePresence, motion } from 'motion/react';
import {
  CalendarPlus,
  ChevronDown,
  FileUp,
  Link2,
  Plus,
  Sparkles,
  Video,
  type LucideIcon,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { AiInfo } from '@/components/AiInfo';
import { Dropdown } from '@/components/Dropdown';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/loading';
import { describeError } from '@/lib/api';
import { useMeetLinks, useQuickMeeting } from '@/lib/calendarApi';
import { useAiStatus } from '@/lib/cockpitApi';
import { FADE_RISE } from '@/lib/motion/patterns';
import { chooseMaker } from './MeetLinkHost';
import { pickMaker, useMeetStore } from './meetStore';
import { cn } from '@/lib/utils';

const MENU_WIDTH = 320;
const MENU_HEIGHT = 360;

/**
 * The Meetings page's "New", as in Google Meet: a link for later, an instant meeting, or a scheduled one (plus Import).
 * Under the items: which account makes the links, switchable here, or how to get one when none can.
 */
export function NewMenu({
  onSchedule,
  onImport,
}: {
  onSchedule: () => void;
  onImport: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ style: CSSProperties; up: boolean } | null>(null);
  const start = useMeetStore((s) => s.start);
  const links = useMeetLinks();
  const makers = links.data?.makers ?? [];
  const [, bump] = useState(0);
  const chosen = chooseMaker(makers);
  const aiOn = (useAiStatus().data?.engine ?? 'none') !== 'none';
  const quick = useQuickMeeting();
  const openSchedule = useMeetStore((s) => s.openSchedule);
  const [said, setSaid] = useState('');
  const describe = () => {
    const text = said.trim();
    if (!text || quick.isPending) return;
    quick.mutate(text, {
      onSuccess: (r) => {
        setOpen(false);
        setSaid('');
        quick.reset();
        openSchedule({
          title: r.title,
          start: r.start,
          minutes: r.minutes,
          repeat: r.repeat,
          guests: r.guests,
          unsure: r.unsure,
          conference: r.conference,
          place: r.place,
          notes: r.notes,
          note: r.note,
          generatedBy: r.generatedBy,
        });
      },
    });
  };

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      const target = e.target as Element | null;
      // The account picker's list is portalled: a click in it is still inside this menu.
      if (
        ref.current?.contains(target) ||
        menuRef.current?.contains(target) ||
        target?.closest?.('[data-floating-menu]')
      )
        return;
      setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  // Portalled above everything (the floating theme switch, dialogs), under the button or above it when there is no
  // room below, following scroll and resize.
  const measure = useCallback(() => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const height = menuRef.current?.offsetHeight ?? MENU_HEIGHT;
    const below = window.innerHeight - rect.bottom;
    const up = below < height + 16 && rect.top > below;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8));
    setPlace({
      up,
      style: {
        left,
        width: MENU_WIDTH,
        ...(up ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }),
      },
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    measure();
    window.addEventListener('scroll', measure, true);
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('scroll', measure, true);
      window.removeEventListener('resize', measure);
    };
  }, [open, measure]);

  const items: { id: string; icon: LucideIcon; label: string; hint: string; run: () => void }[] = [
    {
      id: 'later',
      icon: Link2,
      label: t('meetings.make.later'),
      hint: t('meetings.make.laterHint'),
      run: () => start('later'),
    },
    {
      id: 'instant',
      icon: Video,
      label: t('meetings.make.instant'),
      hint: t('meetings.make.instantHint'),
      run: () => start('instant'),
    },
    {
      id: 'schedule',
      icon: CalendarPlus,
      label: t('meetings.make.schedule'),
      hint: t('meetings.make.scheduleHint'),
      run: onSchedule,
    },
  ];

  const row =
    'flex w-full items-start gap-3 rounded-control px-2.5 py-2 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none';

  return (
    <div ref={ref} className="relative">
      <Button
        size="sm"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Plus className="size-4" aria-hidden />
        {t('meetings.make.open')}
        <ChevronDown className="size-3.5 opacity-70" aria-hidden />
      </Button>
      {createPortal(
        <AnimatePresence>
          {open ? (
            <motion.div
              ref={menuRef}
              data-floating-menu=""
              variants={FADE_RISE}
              initial="hidden"
              animate="shown"
              exit="gone"
              onAnimationStart={measure}
              style={place?.style ?? { visibility: 'hidden' }}
              className={cn(
                'fixed z-[70] rounded-sheet border border-hairline bg-popover p-1 shadow-float',
                place?.up ? 'origin-bottom-left' : 'origin-top-left',
              )}
            >
              {aiOn ? (
                <form
                  className="grid gap-1 px-1 pt-1 pb-1.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    describe();
                  }}
                >
                  <div className="flex items-center gap-2 rounded-control border border-input bg-card/60 px-2.5 focus-within:border-foreground">
                    {quick.isPending ? (
                      <Spinner className="size-4 shrink-0" />
                    ) : (
                      <Sparkles className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    )}
                    <input
                      type="search"
                      value={said}
                      onChange={(e) => setSaid(e.target.value)}
                      disabled={quick.isPending}
                      placeholder={t('meetings.quick.placeholder')}
                      aria-label={t('meetings.quick.label')}
                      autoComplete="off"
                      data-1p-ignore=""
                      data-lpignore="true"
                      className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
                    />
                    <AiInfo feature="meeting-quick" />
                  </div>
                  <p
                    className={cn(
                      'px-0.5 text-xs',
                      quick.error ? 'text-destructive' : 'text-muted-foreground',
                    )}
                  >
                    {quick.error
                      ? describeError(quick.error)
                      : quick.isPending
                        ? t('meetings.quick.working')
                        : t('meetings.quick.hint')}
                  </p>
                  <div role="separator" className="mt-1 h-px bg-hairline" />
                </form>
              ) : null}
              <div role="menu" aria-label={t('meetings.make.menu')} className="grid gap-0.5">
                {items.map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    role="menuitem"
                    className={row}
                    onClick={() => {
                      setOpen(false);
                      it.run();
                    }}
                  >
                    <it.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="grid gap-0.5">
                      <span className="text-sm text-foreground">{it.label}</span>
                      <span className="text-xs text-muted-foreground">{it.hint}</span>
                    </span>
                  </button>
                ))}
                <div role="separator" className="my-1 h-px bg-hairline" />
                <button
                  type="button"
                  role="menuitem"
                  className={row}
                  onClick={() => {
                    setOpen(false);
                    onImport();
                  }}
                >
                  <FileUp className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="text-sm text-foreground">{t('meetings.make.importItem')}</span>
                </button>
              </div>
              <div className="mt-1 border-t border-hairline px-2.5 pt-2 pb-1.5">
                {makers.length > 1 && chosen ? (
                  <div className="grid gap-1">
                    <span className="text-xs text-muted-foreground">
                      {t('meetings.make.makerLabel')}
                    </span>
                    <Dropdown
                      size="sm"
                      width="full"
                      label={t('meetings.make.makerLabel')}
                      value={chosen.id}
                      options={makers.map((m) => ({
                        value: m.id,
                        label: m.ready
                          ? (m.account ?? t(`meetings.make.provider.${m.provider}`))
                          : t('meetings.make.makerAllow', {
                              account: m.account ?? t(`meetings.make.provider.${m.provider}`),
                            }),
                        hint: t(`meetings.make.provider.${m.provider}`),
                      }))}
                      onChange={(id) => {
                        pickMaker(id);
                        bump((n) => n + 1);
                      }}
                    />
                  </div>
                ) : chosen ? (
                  <p className="text-xs text-muted-foreground">
                    {t(`meetings.make.provider.${chosen.provider}`)} ·{' '}
                    {chosen.ready
                      ? t('meetings.make.with', { account: chosen.account ?? '' })
                      : t('meetings.make.makerAllow', { account: chosen.account ?? '' })}
                  </p>
                ) : links.data ? (
                  <p className="text-xs text-muted-foreground">
                    {t('meetings.make.noMaker', { service: t('meetings.make.provider.meet') })}{' '}
                    <Link
                      to="/settings#google"
                      className="text-foreground underline underline-offset-2"
                      onClick={() => setOpen(false)}
                    >
                      {t('meetings.make.connectLink')}
                    </Link>
                  </p>
                ) : null}
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  );
}
