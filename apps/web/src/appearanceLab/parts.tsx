import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw } from 'lucide-react';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';

/** A topic's heading row: its intro, and "Reset this section" when the topic has defaults to go back to. */
export function TopicHead({ intro, onReset }: { intro: ReactNode; onReset?: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-start justify-between gap-4">
      <p className="max-w-xl text-sm text-muted-foreground">{intro}</p>
      {onReset ? (
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0"
          onClick={() => {
            onReset();
            toast.info(t('appearanceLab.resetDone'));
          }}
        >
          <RotateCcw className="size-3.5" />
          {t('appearanceLab.resetSection')}
        </Button>
      ) : null}
    </div>
  );
}

/** A labelled group of controls inside a topic. */
export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid content-start gap-2.5">
      <h3 className="type-micro text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** A few choices in one pill, the picked one sliding under its label. */
export function Choices<T extends string>({
  id,
  label,
  value,
  options,
  onPick,
}: {
  id: string;
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onPick: (value: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex w-fit flex-wrap gap-0.5 rounded-full bg-foreground/[0.06] p-1"
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onPick(o.value)}
            className={cn(
              'relative h-8 rounded-full px-3.5 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
              on ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {on ? (
              <motion.span
                layoutId={`lab-choice-${id}`}
                transition={SPRING.settle}
                className="absolute inset-0 rounded-full bg-card shadow-sm ring-1 ring-border"
              />
            ) : null}
            <span className="relative">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** A switch with its label and a one-line hint. */
export function Toggle({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="grid gap-0.5">
        <Label htmlFor={id}>{label}</Label>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

/** A big pickable tile (a loader, a drop look, a layout), ringed when it is the current one. */
export function Tile({
  on,
  onPick,
  label,
  ringId,
  children,
  className,
}: {
  on: boolean;
  onPick: () => void;
  label: string;
  ringId: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <motion.button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onPick}
      whileTap={{ scale: 0.98, transition: SPRING.press }}
      className={cn(
        'relative grid content-start gap-2 rounded-2xl border p-3 text-left transition-colors',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        on
          ? 'border-foreground/40 bg-foreground/[0.03]'
          : 'border-border hover:border-foreground/25',
        className,
      )}
    >
      {children}
      <span className="text-sm font-medium">{label}</span>
      {on ? (
        <motion.span
          layoutId={`lab-tile-${ringId}`}
          transition={SPRING.settle}
          className="pointer-events-none absolute inset-0 rounded-2xl ring-2 ring-foreground/70"
        />
      ) : null}
    </motion.button>
  );
}
