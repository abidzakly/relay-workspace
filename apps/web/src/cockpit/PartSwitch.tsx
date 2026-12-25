import { ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { SessionView } from '@/lib/sessionApi';
import { cn } from '@/lib/utils';
import { helperState } from './Helper';
import { PartStateIcon, partWord } from './PartPieces';
import { RowMenu, type MenuItem } from './rowMenu';
import { partsOf, shownPartState } from './sessionParts';

/**
 * The header's "Part 2 of 3 ▾" next to an agent's name, shown when its work continued across sessions: it says which
 * part is open, and its menu lists every part with where it stands, to jump between them.
 */
export function PartSwitch({
  s,
  sessions,
  onPick,
  className,
}: {
  s: SessionView;
  sessions: readonly SessionView[];
  onPick: (s: SessionView) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const parts = partsOf(sessions);
  const info = parts.get(s.id);
  if (!info || info.total < 2) return null;
  const items: MenuItem[] = [
    { key: 'h', label: t('cockpit.parts.switchLabel'), heading: true, run: () => {} },
    ...info.chain.parts.map((p, i) => {
      const ps = shownPartState(p);
      const word =
        ps === 'active' ? t(`cockpit.helper.${helperState(p)}`) : partWord(t, ps, p, parts);
      const badge = t('cockpit.parts.badge', { n: i + 1, total: info.total });
      return {
        key: p.id,
        label: `${p.id === s.id ? '✓ ' : ''}${badge} · ${word}`,
        run: () => {
          if (p.id !== s.id) onPick(p);
        },
      };
    }),
  ];
  const ps = shownPartState(s);
  return (
    <RowMenu
      label={t('cockpit.parts.switchTitle', { total: info.total })}
      items={items}
      className={cn('border border-hairline', className)}
      trigger={
        <>
          {ps !== 'active' && <PartStateIcon state={ps} className="size-3" />}
          <span className="whitespace-nowrap tabular-nums">
            {t('cockpit.parts.badge', { n: info.n, total: info.total })}
          </span>
          <ChevronDown aria-hidden className="size-3" />
        </>
      }
    />
  );
}
