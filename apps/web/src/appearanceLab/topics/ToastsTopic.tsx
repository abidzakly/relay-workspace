import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@/components/toast';
import {
  ISLAND_LAYOUT_ID,
  resetIslandPosition,
  useIslandPlacement,
  useIslandStore,
} from '@/components/toast/island';
import { IslandFrame } from '@/components/toast/IslandFrame';
import { BodyPortal } from '@/components/toast/BodyPortal';
import { DEFAULT_SLOT } from '@/components/toast/islandSlots';
import { TOAST_LAYOUTS, useToastPrefs, type ToastLayout } from '@/components/toast/prefs';
import { Button } from '@/components/ui/button';
import { SPRING } from '@/lib/motion/presets';
import { playSound } from '@/lib/sound/engine';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/store/ui';
import { Group, Toggle, TopicHead } from '../parts';

/** The lab's Toasts & island topic: fire every kind of toast and switch layouts live. */
export function ToastsTopic() {
  const { t } = useTranslation();
  const layout = useToastPrefs((s) => s.layout);
  const setLayout = useToastPrefs((s) => s.setLayout);
  const expressive = useToastPrefs((s) => s.expressive);
  const setExpressive = useToastPrefs((s) => s.setExpressive);
  const soundOn = useUiStore((s) => s.soundOn);
  const setSoundOn = useUiStore((s) => s.setSoundOn);
  const [meeting, setMeeting] = useState(false);
  const island = useIslandPlacement();

  const groups: { title: string; items: { label: string; run: () => void }[] }[] = [
    {
      title: t('appearanceLab.toasts.basics'),
      items: [
        {
          label: t('appearanceLab.toasts.success'),
          run: () => toast.success(t('appearanceLab.toasts.samples.success')),
        },
        {
          label: t('appearanceLab.toasts.error'),
          run: () =>
            toast.error(t('appearanceLab.toasts.samples.error'), {
              description: t('appearanceLab.toasts.samples.errorDetail'),
            }),
        },
        {
          label: t('appearanceLab.toasts.warning'),
          run: () => toast.warning(t('appearanceLab.toasts.samples.warning')),
        },
        {
          label: t('appearanceLab.toasts.info'),
          run: () => toast.info(t('appearanceLab.toasts.samples.info')),
        },
      ],
    },
    {
      title: t('appearanceLab.toasts.rich'),
      items: [
        {
          label: t('appearanceLab.toasts.withDetail'),
          run: () =>
            toast.success(t('appearanceLab.toasts.samples.detailTitle'), {
              description: t('appearanceLab.toasts.samples.detail'),
            }),
        },
        {
          label: t('appearanceLab.toasts.withAction'),
          run: () =>
            toast.info(t('appearanceLab.toasts.samples.actionTitle'), {
              action: {
                label: t('toast.undo'),
                onClick: () => toast.success(t('appearanceLab.toasts.samples.restored')),
              },
            }),
        },
        {
          label: t('appearanceLab.toasts.withLink'),
          run: () =>
            toast.success(t('appearanceLab.toasts.samples.linkTitle'), {
              description: t('appearanceLab.toasts.samples.linkDetail'),
              action: { label: t('toast.open'), onClick: () => undefined },
            }),
        },
        {
          label: t('appearanceLab.toasts.long'),
          run: () =>
            toast.info(t('appearanceLab.toasts.samples.long'), {
              description: t('appearanceLab.toasts.samples.longDetail'),
            }),
        },
      ],
    },
    {
      title: t('appearanceLab.toasts.flows'),
      items: [
        {
          label: t('appearanceLab.toasts.promiseOk'),
          run: () => {
            const ms = 1800 + Math.round(Math.random() * 800);
            void toast.promise(new Promise<number>((r) => setTimeout(() => r(ms), ms)), {
              loading: t('appearanceLab.toasts.samples.loading'),
              success: {
                title: t('appearanceLab.toasts.samples.loaded'),
                description: (v) =>
                  t('appearanceLab.toasts.samples.loadedDetail', {
                    seconds: (v / 1000).toFixed(1),
                  }),
              },
              error: t('appearanceLab.toasts.samples.failed'),
            });
          },
        },
        {
          label: t('appearanceLab.toasts.promiseFail'),
          run: () => {
            void toast
              .promise(new Promise((_, no) => setTimeout(() => no(new Error('x')), 2000)), {
                loading: t('appearanceLab.toasts.samples.loading'),
                success: t('appearanceLab.toasts.samples.loaded'),
                error: {
                  title: t('appearanceLab.toasts.samples.failed'),
                  description: t('appearanceLab.toasts.samples.failedDetail'),
                },
              })
              .catch(() => undefined);
          },
        },
      ],
    },
    {
      title: t('appearanceLab.toasts.stress'),
      items: [
        {
          label: t('appearanceLab.toasts.repeat'),
          run: () => {
            for (let i = 0; i < 5; i++)
              setTimeout(() => toast.info(t('appearanceLab.toasts.samples.repeat')), i * 260);
          },
        },
        {
          label: t('appearanceLab.toasts.burst'),
          run: () => {
            const all = [
              () => toast.success(t('appearanceLab.toasts.samples.success')),
              () => toast.info(t('appearanceLab.toasts.samples.info')),
              () => toast.warning(t('appearanceLab.toasts.samples.warning')),
              () =>
                toast.success(t('appearanceLab.toasts.samples.detailTitle'), {
                  description: t('appearanceLab.toasts.samples.detail'),
                }),
              () => toast.error(t('appearanceLab.toasts.samples.error')),
              () => toast.success(t('appearanceLab.toasts.samples.linkTitle')),
            ];
            all.forEach((f, i) => setTimeout(f, i * 140));
          },
        },
      ],
    },
  ];

  return (
    <div className="grid gap-5">
      <TopicHead
        intro={t('appearanceLab.toasts.intro')}
        onReset={() => {
          setLayout('stack');
          setExpressive(false);
          resetIslandPosition();
        }}
      />
      <Group title={t('appearanceLab.toasts.layout')}>
        <div
          className="grid gap-3 sm:grid-cols-3"
          role="radiogroup"
          aria-label={t('appearanceLab.toasts.layout')}
        >
          {TOAST_LAYOUTS.map((id) => (
            <LayoutChoice key={id} id={id} on={layout === id} onPick={() => setLayout(id)} />
          ))}
        </div>
      </Group>

      <div className="grid gap-4 rounded-2xl border border-border p-4 sm:grid-cols-3">
        <Toggle
          id="lab-expressive"
          label={t('appearanceLab.toasts.expressive')}
          hint={t('appearanceLab.toasts.expressiveHint')}
          checked={expressive}
          onChange={setExpressive}
        />
        <Toggle
          id="lab-sound"
          label={t('appearanceLab.toasts.sound')}
          hint={t('appearanceLab.toasts.soundHint')}
          checked={soundOn}
          onChange={(on) => {
            setSoundOn(on);
            if (on) playSound('tick');
          }}
        />
        <Toggle
          id="lab-meeting"
          label={t('appearanceLab.toasts.meeting')}
          hint={t('appearanceLab.toasts.meetingHint')}
          checked={meeting}
          onChange={setMeeting}
        />
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        {groups.map((g) => (
          <Group key={g.title} title={g.title}>
            <div className="flex flex-wrap gap-2">
              {g.items.map((it) => (
                <Button key={it.label} variant="outline" size="sm" onClick={it.run}>
                  {it.label}
                </Button>
              ))}
            </div>
          </Group>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <p className="text-xs text-muted-foreground">
          {t('toast.island.position')}: {t(`toast.island.slots.${island.slot}`)}
        </p>
        <div className="flex gap-1">
          <Button
            variant="ghost"
            size="sm"
            disabled={island.slot === DEFAULT_SLOT}
            onClick={resetIslandPosition}
          >
            {t('toast.island.reset')}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => toast.dismiss()}>
            {t('appearanceLab.toasts.dismissAll')}
          </Button>
        </div>
      </div>

      {meeting ? <StandInMeeting /> : null}
    </div>
  );
}

function LayoutChoice({ id, on, onPick }: { id: ToastLayout; on: boolean; onPick: () => void }) {
  const { t } = useTranslation();
  return (
    <motion.button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onPick}
      whileTap={{ scale: 0.98, transition: SPRING.press }}
      className={cn(
        'relative grid gap-3 rounded-2xl border p-3 text-left transition-colors',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        on
          ? 'border-foreground/40 bg-foreground/[0.03]'
          : 'border-border hover:border-foreground/25',
      )}
    >
      <Preview id={id} />
      <span className="grid gap-0.5">
        <span className="text-sm font-medium">{t(`toast.layouts.${id}`)}</span>
        <span className="text-xs text-muted-foreground">{t(`toast.layouts.${id}Hint`)}</span>
      </span>
      {on ? (
        <motion.span
          layoutId="lab-toast-layout"
          transition={SPRING.settle}
          className="pointer-events-none absolute inset-0 rounded-2xl ring-2 ring-foreground/70"
        />
      ) : null}
    </motion.button>
  );
}

/** A tiny screen with the layout's toast in its place. */
function Preview({ id }: { id: ToastLayout }) {
  return (
    <span className="relative block h-20 overflow-hidden rounded-xl border border-border bg-muted/40">
      {id === 'stack' ? (
        <span className="absolute right-2 bottom-2 grid w-24">
          <span className="col-start-1 row-start-1 mx-2 h-5 -translate-y-2 rounded-md bg-card/70 ring-1 ring-border" />
          <span className="col-start-1 row-start-1 mx-1 h-5 -translate-y-1 rounded-md bg-card/85 ring-1 ring-border" />
          <span className="col-start-1 row-start-1 flex h-5 items-center gap-1 rounded-md bg-card px-1.5 shadow-sm ring-1 ring-border">
            <span className="size-2 rounded-full bg-success" />
            <span className="h-1 flex-1 rounded bg-foreground/25" />
          </span>
        </span>
      ) : id === 'island' ? (
        <span className="absolute top-2 left-1/2 flex h-5 w-24 -translate-x-1/2 items-center gap-1 rounded-full bg-card px-1.5 shadow-sm ring-1 ring-border">
          <span className="size-2 rounded-full bg-success" />
          <span className="h-1 flex-1 rounded bg-foreground/25" />
        </span>
      ) : (
        <span className="absolute bottom-2 left-1/2 flex h-4 w-20 -translate-x-1/2 items-center gap-1 rounded-full bg-card px-1.5 shadow-sm ring-1 ring-border dark:bg-popover dark:ring-white/10">
          <span className="size-1.5 rounded-full bg-success" />
          <span className="h-1 flex-1 rounded bg-foreground/40" />
        </span>
      )}
    </span>
  );
}

/** A fake live meeting on the island, standing in for the meeting alert (which needs a calendar). */
function StandInMeeting() {
  const { t } = useTranslation();
  const taken = useIslandStore((s) => s.toast);
  const place = useIslandPlacement();
  const out = place.row === 'top' ? -1 : 1;
  const setMeeting = useIslandStore((s) => s.setMeeting);
  const [start] = useState(() => Date.now() - 4 * 60_000);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setMeeting(true);
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(id);
      setMeeting(false);
    };
  }, [setMeeting]);
  const sec = Math.floor((now - start) / 1000);
  const clock = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  return (
    <BodyPortal>
      <div className={place.className} style={place.style}>
        <IslandFrame placement={place} active={!taken}>
          <AnimatePresence>
            {!taken ? (
              <motion.section
                key="meeting-island"
                layoutId={ISLAND_LAYOUT_ID}
                layout
                initial={{ opacity: 0, y: 28 * out, scale: 0.86 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 20 * out, scale: 0.92 }}
                transition={SPRING.settle}
                style={{ borderRadius: 999, transformOrigin: place.origin }}
                className={cn(
                  'glass',
                  'pointer-events-auto relative isolate overflow-hidden text-foreground',
                )}
              >
                <motion.div
                  layout="position"
                  initial={{ opacity: 0, filter: 'blur(4px)' }}
                  animate={{ opacity: 1, filter: 'blur(0px)' }}
                  exit={{ opacity: 0 }}
                  className="flex items-center gap-2.5 py-2 pr-3.5 pl-3.5"
                >
                  <span className="relative flex size-2.5 items-center justify-center" aria-hidden>
                    <span className="absolute inset-0 animate-ping rounded-full bg-emphasis/60" />
                    <span className="relative size-2 rounded-full bg-emphasis" />
                  </span>
                  <span className="type-micro text-emphasis">
                    {t('appearanceLab.toasts.samples.live')}
                  </span>
                  <span className="text-sm font-medium">
                    {t('appearanceLab.toasts.samples.meetingTitle')}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    {clock}
                  </span>
                </motion.div>
              </motion.section>
            ) : null}
          </AnimatePresence>
        </IslandFrame>
      </div>
    </BodyPortal>
  );
}
