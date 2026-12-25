import { ChevronDown } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

const KEY = (id: string) => `relay.testBench.fold.${id}`;

function readOpen(id: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(KEY(id));
    return v === null ? fallback : v === '1';
  } catch {
    return fallback;
  }
}

/**
 * A Test Bench checklist section whose heading folds its body. The open state is kept per section in this browser,
 * so a long list of done findings stays out of the way after a reload.
 */
export function FoldSection({
  id,
  title,
  count,
  defaultOpen = true,
  action,
  children,
}: {
  id: string;
  title: string;
  count: number;
  defaultOpen?: boolean;
  /** Shown at the right of the heading, outside the toggle. */
  action?: ReactNode;
  children: ReactNode;
}) {
  const bodyId = useId();
  const [open, setOpen] = useState(() => readOpen(id, defaultOpen));
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem(KEY(id), next ? '1' : '0');
    } catch {
      // Storage full or blocked: the fold still works for this visit.
    }
  };
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={toggle}
          className="group -m-1 flex min-w-0 items-center gap-1.5 rounded-control p-1 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ChevronDown
            aria-hidden
            className={cn(
              'size-3.5 shrink-0 text-muted-foreground transition-transform duration-300 ease-settle group-hover:text-foreground motion-reduce:transition-none',
              !open && '-rotate-90',
            )}
          />
          <h2 className="font-mono text-xs tracking-wide text-muted-foreground uppercase group-hover:text-foreground">
            {title} · {count}
          </h2>
        </button>
        {action ? <div className="ml-auto shrink-0">{action}</div> : null}
      </div>
      <div id={bodyId} className="collapse-body" data-open={open} inert={!open}>
        <div className="min-h-0 overflow-hidden">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-2">{children}</div>
        </div>
      </div>
    </section>
  );
}
