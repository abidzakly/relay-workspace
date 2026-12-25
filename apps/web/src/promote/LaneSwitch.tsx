import { useTranslation } from 'react-i18next';
import type { Lane, PromoteConfig } from '@relay/shared';
import { cn } from '@/lib/utils';

/** The two promotions as one switch: develop to pre-prod, and pre-prod to prod. */
export function LaneSwitch({
  lane,
  onChange,
  config,
}: {
  lane: Lane;
  onChange: (l: Lane) => void;
  config: PromoteConfig | null;
}) {
  const { t } = useTranslation();
  const pre = config?.targetBranch ?? 'pre-prod';
  const lanes: { id: Lane; from: string; to: string }[] = [
    { id: 'preprod', from: config?.sourceBranch ?? 'develop', to: pre },
    { id: 'prod', from: pre, to: config?.prodBranch ?? 'prod' },
  ];
  return (
    <div role="tablist" aria-label={t('promote.lane.label')} className="pm-lanes">
      {lanes.map((l) => (
        <button
          key={l.id}
          type="button"
          role="tab"
          aria-selected={lane === l.id}
          className={cn('pm-lane', lane === l.id && 'pm-lane-on')}
          onClick={() => onChange(l.id)}
        >
          <span className="type-micro">{t(`promote.lane.${l.id}`)}</span>
          <span className="pb-label">
            {l.from} <span aria-hidden>→</span>
            <span className="sr-only">{t('promote.lane.to')}</span> {l.to}
          </span>
        </button>
      ))}
    </div>
  );
}
