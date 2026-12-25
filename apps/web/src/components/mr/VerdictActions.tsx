import { CheckCheck, HelpCircle, Reply, Wrench, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ExplainThreadResult } from '@relay/shared';
import { Button } from '@/components/ui/button';
import { useReplyDraft } from './replyDraft';

type Action = 'fix' | 'reply' | 'replyResolve' | 'ask';

/** What the verdict suggests, the lead action first. Pure; exported for tests. */
export function verdictActions(verdict: ExplainThreadResult['verdict']): Action[] {
  switch (verdict) {
    case 'valid':
    case 'partly':
      return ['fix', 'reply'];
    case 'addressed':
      return ['replyResolve', 'reply'];
    case 'mismatch':
    case 'unclear':
      return ['ask'];
  }
}

const ICON: Record<Action, LucideIcon> = {
  fix: Wrench,
  reply: Reply,
  replyResolve: CheckCheck,
  ask: HelpCircle,
};

/**
 * The next step the AI's verdict suggests, one click away: the reviewer is right → fix it now (the agent panel's Fix,
 * with this conversation); already addressed → reply and resolve; doesn't match or unclear → ask the reviewer. A
 * reply only fills the thread's reply box: nothing goes to GitLab until the user sends it.
 */
export function VerdictActions({
  r,
  discussionId,
  onFix,
}: {
  r: ExplainThreadResult;
  discussionId: string;
  /** Points at the agent panel's Fix button. */
  onFix: () => void;
}) {
  const { t } = useTranslation();
  const fill = useReplyDraft((s) => s.fill);
  const run = (a: Action) => {
    if (a === 'fix') onFix();
    else fill(discussionId, r.suggestedReply, a === 'replyResolve');
  };
  const actions = verdictActions(r.verdict);
  return (
    <div
      className="flex flex-wrap items-center gap-2"
      role="group"
      aria-label={t('mrDetail.suggest.label')}
    >
      <span className="text-xs text-muted-foreground">{t('mrDetail.suggest.label')}</span>
      {actions.map((a, i) => {
        const Icon = ICON[a];
        return (
          <Button
            key={a}
            type="button"
            size="sm"
            variant={i === 0 ? 'default' : 'outline'}
            className="h-7 px-2.5 text-xs"
            title={t(`mrDetail.suggest.${a}Hint`)}
            onClick={() => run(a)}
          >
            <Icon className="size-3.5" aria-hidden />
            {t(`mrDetail.suggest.${a}`)}
          </Button>
        );
      })}
    </div>
  );
}
