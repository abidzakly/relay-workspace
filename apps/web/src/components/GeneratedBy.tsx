import { useEffect } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { ENGINE_LABELS, agentModelLabel, type AiGeneratedBy } from '@relay/shared';
import { cn } from '@/lib/utils';
import { notifyGeneratedByFallback } from './ModelFallbackAlert';
import { Stamp } from './Stamp';

/** "Claude Code · Opus 5.5 · high effort · Work": agent, model, effort (when set) and account (when there are several). */
export function generatedByWho(by: AiGeneratedBy, t: TFunction): string {
  return [
    ENGINE_LABELS[by.engine],
    by.model === 'default' ? t('aiInfo.by.defaultModel') : agentModelLabel(by.model),
    ...(by.effort ? [t('aiInfo.by.effort', { effort: by.effort })] : []),
    ...(by.account ? [by.account.label] : []),
  ].join(' · ');
}

/**
 * The agent, model and effort behind an AI answer, shown under it with the time. `verb`: `filled` where the AI filled a
 * form in, `suggested` for a suggestion. A refused model raises the fallback alert.
 */
export function GeneratedBy({
  by,
  verb = 'generated',
  className,
}: {
  by: AiGeneratedBy;
  verb?: 'generated' | 'filled' | 'suggested';
  className?: string;
}) {
  const { t } = useTranslation();
  useEffect(() => notifyGeneratedByFallback(by), [by]);
  return (
    <p className={cn('text-2xs text-muted-foreground', className)}>
      {t(`aiInfo.by.${verb}`, { who: generatedByWho(by, t) })}
      {by.switchedFrom && by.switchedFrom.length > 0 && (
        <span className="text-warning">
          {' '}
          ·{' '}
          {t('accounts.generatedSwitched', {
            from: by.switchedFrom.map((a) => a.label).join(', '),
          })}
        </span>
      )}
      {by.fallbackFrom && (
        <span className="text-warning">
          {' '}
          · {t('aiInfo.by.unavailable', { model: agentModelLabel(by.fallbackFrom) })}
        </span>
      )}
      {by.at != null && (
        <>
          {' · '}
          <Stamp at={by.at} />
        </>
      )}
    </p>
  );
}
