import { X } from 'lucide-react';
import { Link } from 'react-router';
import { Trans, useTranslation } from 'react-i18next';
import type { StateCard } from '@relay/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { Select } from '@/components/ui/select';
import { hasNotionUserId, monthKey, monthLabel, monthOptions } from '@/lib/cardScope';
import { useSettings } from '@/lib/settingsApi';
import { useUiStore, type BoardRange, type CardMonth } from '@/store/ui';

/** `YYYY-MM-DD` of a local date. */
const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The last 30 days, today included: what "Custom range" starts with. */
function lastMonthRange(): BoardRange {
  const to = new Date();
  const from = new Date(to.getFullYear(), to.getMonth(), to.getDate() - 29);
  return { from: ymd(from), to: ymd(to) };
}

/**
 * The month the card views show (the card's KPI month). Persisted, and shared by the Board and the Overview.
 * `allowRange` (the Board) adds "Custom range": a persisted range on the card's Notion created date that replaces
 * the month while it is set.
 */
export function MonthFilter({
  cards,
  allowRange = false,
}: {
  cards: readonly StateCard[];
  allowRange?: boolean;
}) {
  const month = useUiStore((s) => s.cardMonth);
  const setMonth = useUiStore((s) => s.setCardMonth);
  const range = useUiStore((s) => s.boardRange);
  const setRange = useUiStore((s) => s.setBoardRange);
  const { t } = useTranslation();
  const months = monthOptions(cards).filter((m) => m !== monthKey());
  // A fixed month that no card has any more is still offered, so the select never shows a blank.
  const fixed = month !== 'current' && month !== 'all' && !months.includes(month) ? [month] : [];
  const ranged = allowRange && range !== null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        aria-label={t('overview.month.label')}
        value={ranged ? 'range' : month}
        onChange={(e) => {
          if (e.target.value === 'range') {
            setRange(range ?? lastMonthRange());
            return;
          }
          if (allowRange) setRange(null);
          setMonth(e.target.value as CardMonth);
        }}
        className="w-44"
      >
        <option value="current">{t('overview.month.current')}</option>
        {[...fixed, ...months].map((m) => (
          <option key={m} value={m}>
            {monthLabel(m)}
          </option>
        ))}
        <option value="all">{t('overview.month.all')}</option>
        {allowRange && <option value="range">{t('overview.month.range')}</option>}
      </Select>
      {ranged && (
        <>
          <DatePicker
            kind="date"
            className="w-40"
            aria-label={t('overview.month.from')}
            placeholder={t('overview.month.from')}
            value={range.from ?? ''}
            {...(range.to ? { max: range.to } : {})}
            onChange={(from) => setRange({ ...range, from: from || null })}
          />
          <DatePicker
            kind="date"
            className="w-40"
            aria-label={t('overview.month.to')}
            placeholder={t('overview.month.to')}
            value={range.to ?? ''}
            {...(range.from ? { min: range.from } : {})}
            onChange={(to) => setRange({ ...range, to: to || null })}
          />
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('overview.month.clearRange')}
            title={t('overview.month.clearRange')}
            onClick={() => setRange(null)}
          >
            <X />
          </Button>
        </>
      )}
    </div>
  );
}

/**
 * Everything shows only my cards and MRs, and the sync fetches nothing for someone it cannot identify. This says
 * which identity is missing, so an empty view is never a mystery.
 */
export function NoIdentityNotice() {
  const settings = useSettings();
  const { t } = useTranslation();
  const s = settings.data;
  if (!s) return null;
  const notion = hasNotionUserId(s.notion.assigneeAliases);
  const gitlab = !!s.gitlab.myUsername;
  if (notion && gitlab) return null;
  return (
    <Alert>
      <AlertTitle>{t('overview.identity.title')}</AlertTitle>
      <AlertDescription>
        {!notion && (
          <span className="block">
            <Trans
              i18nKey="overview.identity.notion"
              components={[
                <Link
                  key="notion"
                  to="/settings#notion"
                  className="underline underline-offset-4"
                />,
              ]}
            />
          </span>
        )}
        {!gitlab && (
          <span className="block">
            <Trans
              i18nKey="overview.identity.gitlab"
              components={[
                <Link
                  key="gitlab"
                  to="/settings#gitlab"
                  className="underline underline-offset-4"
                />,
              ]}
            />
          </span>
        )}
      </AlertDescription>
    </Alert>
  );
}
