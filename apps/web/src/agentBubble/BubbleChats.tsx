import { useTranslation } from 'react-i18next';
import { chatOfState, diagnosisOfState, type BuildView } from '@relay/shared';
import { Markdown } from '@/components/Markdown';
import { ConversationView } from '@/cockpit/ConversationView';
import { useMarkSeen } from '@/cockpit/useMarkSeen';
import { BuildChatThread, CODE_HL } from '@/builds/BuildChatThread';
import type { SessionView } from '@/lib/sessionApi';

/** One agent's chat in the bubble: the Cockpit's own conversation, in its small layout. */
export function BubbleSessionChat({ s }: { s: SessionView | null }) {
  const { t } = useTranslation();
  // A finished turn shown here counts as seen, as in the Cockpit.
  useMarkSeen(s);
  if (!s) {
    return (
      <p className="p-6 text-center text-sm text-muted-foreground">{t('agentBubble.ended')}</p>
    );
  }
  return <ConversationView key={s.id} s={s} variant="bubble" />;
}

/** A failed build's diagnosis and its follow-up chat, as under the diagnosis on Builds. */
export function BubbleBuildChat({ build }: { build: BuildView | null }) {
  const { t } = useTranslation();
  if (!build) {
    return (
      <p className="p-6 text-center text-sm text-muted-foreground">{t('agentBubble.buildGone')}</p>
    );
  }
  const d = diagnosisOfState(build.job.state);
  return (
    <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto p-3">
      {d && (
        <div className="grid gap-1 rounded-control border border-primary/15 bg-primary/[0.04] p-2.5">
          <p className="text-2xs font-semibold tracking-[0.08em] text-muted-foreground uppercase">
            {t('agentBubble.build.diagnosis')}
          </p>
          <Markdown source={d.headline} className={`text-sm font-medium ${CODE_HL} [&_p]:m-0`} />
          <Markdown
            source={d.cause}
            repo={build.job.repoId}
            className={`text-xs leading-relaxed text-muted-foreground ${CODE_HL}`}
          />
        </div>
      )}
      <BuildChatThread
        key={build.job.id}
        jobId={build.job.id}
        repo={build.job.repoId}
        kept={chatOfState(build.job.state)}
      />
    </div>
  );
}
