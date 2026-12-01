import { Layers } from 'lucide-react';
import type { ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import type { ReviewScope, ReviewScopeMode } from '@relay/shared';

/** The review's diff scope from the URL: `?scope=full` = the full diff, else a stacked branch's own changes. */
export function useReviewScope(): ReviewScopeMode {
  const [params] = useSearchParams();
  return params.get('scope') === 'full' ? 'full' : 'own';
}

const Ref = ({ children }: { children?: ReactNode }) => (
  <code className="font-mono text-xs text-foreground wrap-anywhere">{children}</code>
);

/**
 * On a stacked branch: which diff is on screen (own changes on top of the parent, or the full diff) and the switch.
 * Renders nothing when the branch has no stack parent.
 */
export function ScopeBar({ scope, comments }: { scope?: ReviewScope; comments?: boolean }) {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  if (!scope?.parent) return null;
  const own = scope.mode === 'own';
  const toggle = () => {
    const next = new URLSearchParams(params);
    if (own) next.set('scope', 'full');
    else next.delete('scope');
    setParams(next, { replace: true });
  };
  return (
    <div className="rv-card flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
      <Layers className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">
        {own ? (
          <Trans
            i18nKey="review.scope.own"
            values={{ parent: scope.parent }}
            components={[<Ref key="p" />]}
          />
        ) : (
          <Trans
            i18nKey="review.scope.full"
            values={{ base: scope.base, parent: scope.parent }}
            components={[<Ref key="b" />, <Ref key="p" />]}
          />
        )}
        {own && comments && <span className="block text-xs">{t('review.scope.commentHint')}</span>}
      </span>
      <button
        type="button"
        onClick={toggle}
        className="shrink-0 text-xs font-medium text-primary-ink underline-offset-2 hover:underline"
      >
        {own ? t('review.scope.showFull') : t('review.scope.showOwn')}
      </button>
    </div>
  );
}
