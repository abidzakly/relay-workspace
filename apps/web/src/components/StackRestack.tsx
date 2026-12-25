import { Bot, GitBranch, Loader2, TriangleAlert, Wrench } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { Link } from 'react-router';
import type { MrDetail } from '@relay/shared';
import { RestackAiDialog } from '@/components/mr/RestackAiDialog';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Switch } from '@/components/ui/switch';
import { describeError } from '@/lib/api';
import { useAutoRestack, useRestack, useRestackWithAi } from '@/lib/stackRestackApi';

/**
 * The parent of this stacked MR got new pushes (a review fix) after this MR was built on it. The merge gate blocks
 * it until it is restacked: by Relay (rebase of this MR's own commits onto the parent's new head, lease push), or by
 * an agent session when Relay's restack conflicts.
 */
export function StackRestack({ d }: { d: MrDetail }) {
  const { t } = useTranslation();
  const { mr } = d;
  const st = mr.stack;
  const restack = useRestack(mr.repoId);
  const ai = useRestackWithAi(mr.repoId, mr.iid);
  const auto = useAutoRestack();
  const { confirm, confirmDialog } = useConfirm();
  const [aiOpen, setAiOpen] = useState(false);
  if (!st?.parentMoved) return null;

  const parent = st.parentIid !== null ? `!${st.parentIid}` : (st.parentBranch ?? '');
  const state = st.restack?.state ?? null;
  const busy = restack.isPending || state === 'running';

  const risks = (
    <ul className="grid list-disc gap-1 pl-5 text-sm">
      <li>{t('mrDetail.restack.risk.rewrite')}</li>
      <li>{t('mrDetail.restack.risk.approval')}</li>
      <li>{t('mrDetail.restack.risk.others')}</li>
    </ul>
  );

  const onRestack = async () => {
    if (st.parentIid === null) return;
    const ok = await confirm({
      title: t('mrDetail.restack.confirmTitle', { parent }),
      description: risks,
      confirmLabel: t('mrDetail.restack.button'),
    });
    if (ok) restack.mutate(st.parentIid);
  };

  const onAi = () => setAiOpen(true);

  const outcome = restack.data;
  const error = restack.error ?? ai.error;

  return (
    <section
      aria-labelledby="mr-restack-title"
      className="grid min-w-0 gap-2 rounded-control border border-warning/40 bg-warning/5 p-3"
    >
      <h3 id="mr-restack-title" className="flex items-center gap-1.5 text-sm font-semibold">
        <GitBranch aria-hidden className="size-4" />
        {t('mrDetail.restack.title')}
      </h3>
      <p className="text-sm [overflow-wrap:anywhere]">
        {st.parentMerged
          ? t('mrDetail.restack.whyMerged', { parent })
          : t('mrDetail.restack.why', { parent })}
      </p>

      {state && (
        <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]" role="status">
          {state === 'conflict' && st.restack?.analysis
            ? t('mrDetail.restack.state.analyze')
            : t(`mrDetail.restack.state.${state}`)}
          {st.restack?.message ? ` ${st.restack.message}` : ''}
        </p>
      )}
      {state === 'conflict' && st.restack && (
        <div className="grid gap-2 rounded-control border border-destructive/40 bg-card p-2.5">
          <p className="flex items-start gap-1.5 text-sm font-medium">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
            {st.restack.analysis
              ? t('mrDetail.restack.analyzeErrors', { count: st.restack.analysis.errors.length })
              : t('mrDetail.restack.conflictFiles', { count: st.restack.conflicts.length })}
          </p>
          {st.restack.analysis && (
            <>
              <p className="text-xs text-muted-foreground">{t('mrDetail.restack.analyzeHint')}</p>
              <ul className="grid gap-0.5 font-mono text-xs">
                {st.restack.analysis.errors.map((e) => (
                  <li key={e} className="[overflow-wrap:anywhere]">
                    {e}
                  </li>
                ))}
              </ul>
            </>
          )}
          {st.restack.commit && (
            <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {t('mrDetail.restack.conflictCommit')}{' '}
              <span className="font-mono">{st.restack.commit.sha.slice(0, 8)}</span>{' '}
              {st.restack.commit.subject}
            </p>
          )}
          {st.restack.conflicts.length > 0 && (
            <ul className="grid gap-0.5 font-mono text-xs">
              {st.restack.conflicts.map((f) => (
                <li key={f} className="truncate" title={f}>
                  {f}
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" asChild>
              <Link to={`/mrs/${encodeURIComponent(mr.repoId)}/${mr.iid}/restack`}>
                <Wrench aria-hidden />
                {t('mrDetail.restack.resolveManually')}
              </Link>
            </Button>
            <Button size="sm" variant="outline" onClick={onAi} disabled={ai.isPending}>
              {ai.isPending ? (
                <Loader2 aria-hidden className="animate-spin" />
              ) : (
                <Bot aria-hidden />
              )}
              {t('mrDetail.restack.aiButton')}
            </Button>
          </div>
        </div>
      )}
      {state === 'failed' && st.restack?.blockedBy && (
        <p className="text-sm [overflow-wrap:anywhere]">
          <Link
            className="underline underline-offset-2"
            to={`/mrs/${encodeURIComponent(mr.repoId)}/${st.restack.blockedBy}`}
          >
            {t('mrDetail.restack.blockedBy', { mr: `!${st.restack.blockedBy}` })}
          </Link>
        </p>
      )}
      {outcome?.status === 'done' && (
        <p className="text-sm text-success" role="status">
          {outcome.dryRun
            ? t('mrDetail.restack.dryRun')
            : t('mrDetail.restack.done', { count: outcome.restacked.length })}
        </p>
      )}
      {outcome?.status === 'conflict' && state !== 'conflict' && (
        <p className="text-sm text-destructive" role="status">
          {outcome.analysis
            ? t('mrDetail.restack.analyzeFailed', { branch: outcome.branch })
            : t('mrDetail.restack.conflict', { branch: outcome.branch })}
        </p>
      )}
      {error && (
        <p className="text-sm text-destructive [overflow-wrap:anywhere]" role="alert">
          {describeError(error)}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={state === 'conflict' ? 'outline' : 'default'}
          onClick={() => void onRestack()}
          disabled={busy || st.parentIid === null}
        >
          {busy ? <Loader2 aria-hidden className="animate-spin" /> : <GitBranch aria-hidden />}
          {busy ? t('mrDetail.restack.running') : t('mrDetail.restack.button')}
        </Button>
        {state !== 'conflict' && (
          <Button size="sm" variant="outline" onClick={onAi} disabled={busy || ai.isPending}>
            {ai.isPending ? <Loader2 aria-hidden className="animate-spin" /> : <Bot aria-hidden />}
            {t('mrDetail.restack.aiButton')}
          </Button>
        )}
      </div>

      <label className="flex items-start gap-2 text-xs text-muted-foreground">
        <Switch
          checked={auto.auto}
          disabled={auto.loading || auto.set.isPending}
          onCheckedChange={(on) => auto.set.mutate(on)}
          aria-label={t('mrDetail.restack.autoLabel')}
        />
        <span>
          <span className="font-medium text-foreground">{t('mrDetail.restack.autoLabel')}</span>
          <br />
          {t('mrDetail.restack.autoHint')}
        </span>
      </label>
      {confirmDialog}
      <RestackAiDialog
        repo={mr.repoId}
        iid={mr.iid}
        ai={ai}
        conflicts={st.restack?.conflicts ?? []}
        title={t('mrDetail.restack.aiConfirmTitle')}
        intro={t('mrDetail.restack.aiIntro')}
        open={aiOpen}
        onClose={() => setAiOpen(false)}
      />
    </section>
  );
}
