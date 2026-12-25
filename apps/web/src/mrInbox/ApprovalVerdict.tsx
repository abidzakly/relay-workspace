import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { InboxMr } from '@relay/shared';
import { useUserLabel } from '@/components/MrBits';
import { cn } from '@/lib/utils';
import { shortAge } from './age';
import { VERDICT_COLOR, VERDICT_TONE, type Verdict } from './approval';
import './inbox.css';

/** A ring that fills k/n; full = a check inside. Decorative: the count or word sits next to it. */
export function VerdictRing({ v, size = 16 }: { v: Verdict; size?: number }) {
  const stroke = 2;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const full = v.kind === 'approved' || v.kind === 'merged';
  const share = full ? 1 : v.total > 0 ? v.approved / v.total : 0;
  const color = VERDICT_COLOR[v.kind];
  return (
    <span
      aria-hidden
      className="relative inline-grid shrink-0 place-items-center"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill={full ? color : 'none'}
          stroke={full ? color : 'var(--border)'}
          strokeWidth={stroke}
        />
        {!full && share > 0 && (
          <circle
            className="ibx-ring-arc"
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeDasharray={c}
            strokeDashoffset={c * (1 - share)}
          />
        )}
      </svg>
      {full && (
        <Check
          className="absolute text-background"
          style={{ width: size * 0.62, height: size * 0.62 }}
          strokeWidth={3.5}
        />
      )}
    </span>
  );
}

/** The verdict in words: "Approved", "1 of 2", "No approvals". */
export function useVerdictText(): (v: Verdict) => string {
  const { t } = useTranslation();
  return (v) =>
    v.kind === 'partial'
      ? t('mrInbox.verdict.partial', { approved: v.approved, total: v.total })
      : t(`mrInbox.verdict.${v.kind}`);
}

/**
 * The Approval column: ring + `k/n`, green only when fully approved. Hover lists each reviewer and what they did; a
 * small "you" marks my own approval.
 */
export function ApprovalCell({ m, v, size = 16 }: { m: InboxMr; v: Verdict; size?: number }) {
  const { t } = useTranslation();
  const label = useUserLabel();
  const text = useVerdictText();
  const lines = m.reviewers.map(
    (r) =>
      `${label(r.username)}: ${
        r.approved
          ? r.approvedAt
            ? t('mrInbox.verdict.approvedAgo', { ago: shortAge(Date.now() - r.approvedAt) })
            : t('mrInbox.verdict.approvedNoTime')
          : r.commented
            ? t('mrInbox.verdict.commentedOnly')
            : t('mrInbox.verdict.waiting')
      }`,
  );
  const title = [text(v), ...lines].join('\n');
  if (v.kind === 'no_reviewers' || v.kind === 'closed') {
    return (
      <span className="text-xs text-muted-foreground" title={title}>
        <span aria-hidden>—</span>
        <span className="sr-only">{text(v)}</span>
      </span>
    );
  }
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5',
        size > 18 ? 'text-sm' : 'text-xs',
        VERDICT_TONE[v.kind],
      )}
      title={title}
    >
      <VerdictRing v={v} size={size} />
      <span className="font-mono tabular-nums">
        {v.approved}/{v.total}
      </span>
      {v.mine && <span className="text-2xs text-muted-foreground">{t('mrInbox.verdict.you')}</span>}
      <span className="sr-only">{text(v)}</span>
    </span>
  );
}
