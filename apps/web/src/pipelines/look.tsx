import {
  Ban,
  Check,
  CircleDashed,
  CircleDot,
  CircleHelp,
  CirclePlay,
  Clock,
  type LucideIcon,
  Minus,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { CI_STATUSES, type CiKnownStatus } from '@relay/shared';
import { cn } from '@/lib/utils';

type Tone = 'done' | 'live' | 'wait' | 'broken' | 'quiet' | 'manual';

const LOOK: Record<CiKnownStatus, { icon: LucideIcon; tone: Tone }> = {
  created: { icon: CircleDashed, tone: 'wait' },
  waiting_for_resource: { icon: CircleDashed, tone: 'wait' },
  preparing: { icon: CircleDashed, tone: 'wait' },
  pending: { icon: CircleDashed, tone: 'wait' },
  running: { icon: CircleDot, tone: 'live' },
  canceling: { icon: Ban, tone: 'live' },
  success: { icon: Check, tone: 'done' },
  failed: { icon: X, tone: 'broken' },
  canceled: { icon: Ban, tone: 'quiet' },
  skipped: { icon: Minus, tone: 'quiet' },
  manual: { icon: CirclePlay, tone: 'manual' },
  scheduled: { icon: Clock, tone: 'manual' },
};

const known = (s: string): s is CiKnownStatus => (CI_STATUSES as readonly string[]).includes(s);

export function lookOf(status: string): { icon: LucideIcon; tone: Tone; key: string } {
  if (known(status)) return { ...LOOK[status], key: status };
  return { icon: CircleHelp, tone: 'quiet', key: 'unknown' };
}

/** The status word, translated. GitLab's own value when it is one Relay does not know. */
export function useStatusWord(): (status: string) => string {
  const { t } = useTranslation();
  return (status) => {
    const { key } = lookOf(status);
    return key === 'unknown' ? status : t(`pipelines.status.${key as CiKnownStatus}`);
  };
}

/** A status stop: the round mark every pipeline and job carries. Colour is never the only signal: the icon differs too. */
export function StatusMark({ status, className }: { status: string; className?: string }) {
  const { icon: Icon, tone } = lookOf(status);
  return (
    <span className={cn('ci-mark', className)} data-tone={tone} aria-hidden>
      <Icon className="size-3" strokeWidth={2.5} />
    </span>
  );
}

/** `4m 12s` from seconds. */
export function formatDuration(s: number | null): string | null {
  if (s === null || !Number.isFinite(s)) return null;
  const total = Math.round(s);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${sec}s`;
  return `${sec}s`;
}
