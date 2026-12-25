import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import {
  ArrowRight,
  Check,
  Copy,
  FileCode,
  RotateCcw,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import type { BuildChatTurn, BuildDiagnosis, BuildFailureCategory, BuildView } from '@relay/shared';
import {
  chatOfState,
  diagnosisOfState,
  hasQuickFixInState,
  previewItemsOfState,
  type BuildAction,
} from '@relay/shared';
import { AiInfo } from '@/components/AiInfo';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { GeneratedBy } from '@/components/GeneratedBy';
import { Markdown } from '@/components/Markdown';
import { Spinner } from '@/components/loading';
import { ApiError, describeError } from '@/lib/api';
import {
  useAiRetryBuild,
  useBuildDiagnosis,
  useBuildFixSession,
  useRebuild,
  useRediagnoseBuild,
} from '@/lib/buildApi';
import { sessionHref } from '@/lib/mrSessions';
import { cn } from '@/lib/utils';
import { BuildChatThread, CODE_HL } from './BuildChatThread';
import { QuickFix } from './QuickFix';
import { toastCopied } from '@/components/toast';

const TONE: Record<BuildFailureCategory, 'destructive' | 'warning' | 'secondary' | 'outline'> = {
  conflict: 'destructive',
  compile: 'destructive',
  dependency: 'warning',
  signing: 'warning',
  flavor: 'warning',
  config: 'warning',
  infra: 'secondary',
  timeout: 'secondary',
  unknown: 'outline',
};

/** Where the signing upload of a row sits, so "Upload signing files" can bring it into view. */
export const signingAnchor = (jobId: string) => `signing-${jobId}`;

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <p className="text-2xs font-semibold tracking-[0.08em] text-muted-foreground uppercase">
      {children}
    </p>
  );
}

function PathChip({ path, line, note }: { path: string; line: number | null; note: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const label = line ? `${path}:${line}` : path;
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <button
        type="button"
        title={t('builds.diagnose.copyPath', { path: label })}
        aria-label={t('builds.diagnose.copyPath', { path: label })}
        onClick={() => {
          void navigator.clipboard.writeText(label).then(() => {
            setCopied(true);
            toastCopied();
            setTimeout(() => setCopied(false), 1200);
          });
        }}
        className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-control border border-hairline bg-background/80 px-2 py-1 font-mono text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <FileCode className="size-3.5 shrink-0 text-primary-ink" aria-hidden />
        <span className="truncate">{label}</span>
        {copied ? (
          <Check className="size-3 shrink-0 text-success" aria-hidden />
        ) : (
          <Copy className="size-3 shrink-0 text-muted-foreground" aria-hidden />
        )}
      </button>
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
    </li>
  );
}

/**
 * "Analyze with AI" on a failed build: what broke (the headline), why, where, at most three steps, and actions built
 * from what the AI found, each one checked by the server. Under it, a short chat for follow-up questions.
 */
export function DiagnosisPanel({
  view,
  baseBranch,
  onChooseFlavor,
}: {
  view: BuildView;
  baseBranch: string;
  /** The existing "choose a flavor and build again"; null when it does not apply. */
  onChooseFlavor: (() => void) | null;
}) {
  const { t } = useTranslation();
  const { job } = view;
  const diagnosis = useBuildDiagnosis(job.id, true, diagnosisOfState(job.state));
  const again = useRediagnoseBuild(job.id);
  const d = diagnosis.data;

  return (
    <section
      aria-label={t('builds.diagnose.label')}
      className="grid animate-in gap-4 rounded-surface border border-primary/25 bg-primary/[0.04] p-4 duration-300 fade-in slide-in-from-top-1"
    >
      <header className="flex flex-wrap items-center gap-2">
        <p className="flex items-center gap-1.5 text-2xs font-semibold tracking-[0.08em] text-primary-ink uppercase">
          <Sparkles className="size-3.5" aria-hidden /> {t('builds.diagnose.label')}
        </p>
        <AiInfo feature={['build-diagnose', 'build-diagnose-chat']} />
        {d && (
          <Badge variant={TONE[d.category]}>{t(`builds.diagnose.category.${d.category}`)}</Badge>
        )}
        {d?.confidence === 'low' && (
          <Badge variant="warning" className="gap-1">
            <TriangleAlert className="size-3" aria-hidden /> {t('builds.diagnose.lowConfidence')}
          </Badge>
        )}
        {d && (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto h-7 px-2 text-2xs text-muted-foreground"
            disabled={again.isPending}
            onClick={() => again.mutate()}
          >
            {again.isPending ? (
              <Spinner className="size-3" aria-hidden />
            ) : (
              <RotateCcw className="size-3" aria-hidden />
            )}
            {t('builds.diagnose.regenerate')}
          </Button>
        )}
      </header>

      {(diagnosis.isPending || again.isPending) && !d && <Reading />}
      {diagnosis.isError && !d && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-destructive">{describeError(diagnosis.error)}</p>
          <Button size="sm" variant="outline" onClick={() => void diagnosis.refetch()}>
            <RotateCcw className="size-3.5" aria-hidden /> {t('builds.diagnose.tryAgain')}
          </Button>
        </div>
      )}
      {again.isError && <p className="text-xs text-destructive">{describeError(again.error)}</p>}

      {d && (
        <div className={cn('grid gap-4', again.isPending && 'opacity-60')}>
          <div className="grid gap-1.5">
            <h3 className="text-lg leading-snug font-semibold text-balance">
              <Markdown source={d.headline} className={`${CODE_HL} [&_p]:m-0`} />
            </h3>
            <Markdown
              source={d.cause}
              className={`text-sm leading-relaxed text-foreground/85 ${CODE_HL} [&_p]:m-0`}
            />
          </div>

          {d.where.length > 0 && (
            <div className="grid gap-1.5">
              <SectionLabel>{t('builds.diagnose.where')}</SectionLabel>
              <ul className="grid gap-1.5">
                {d.where.map((w) => (
                  <PathChip key={`${w.path}:${w.line ?? ''}`} {...w} />
                ))}
              </ul>
            </div>
          )}

          {d.steps.length > 0 && (
            <div className="grid gap-1.5">
              <SectionLabel>{t('builds.diagnose.steps')}</SectionLabel>
              <ol className="grid gap-2">
                {d.steps.map((step, i) => (
                  <li key={i} className="flex gap-2.5 text-sm">
                    <span
                      aria-hidden
                      className="grid size-5 shrink-0 place-items-center rounded-full bg-foreground text-2xs font-semibold text-background"
                    >
                      {i + 1}
                    </span>
                    <Markdown
                      source={step}
                      className={`min-w-0 leading-relaxed ${CODE_HL} [&_p]:m-0 [&_strong]:text-foreground`}
                    />
                  </li>
                ))}
              </ol>
            </div>
          )}

          {d.actions.length > 0 && (
            <Actions
              diagnosis={d}
              view={view}
              baseBranch={baseBranch}
              onChooseFlavor={onChooseFlavor}
            />
          )}

          {/* A new diagnosis starts a new chat: the server cleared the kept one. */}
          <AskMore
            key={`${d.headline}\n${d.cause}`}
            jobId={job.id}
            repo={job.repoId}
            kept={chatOfState(job.state)}
          />
          <GeneratedBy by={d.generatedBy} />
        </div>
      )}
    </section>
  );
}

function Reading() {
  const { t } = useTranslation();
  return (
    <div className="grid gap-2" aria-live="polite">
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner className="size-3.5" aria-hidden /> {t('builds.diagnose.reading')}
      </p>
      <div className="grid gap-1.5" aria-hidden>
        <div className="h-5 w-3/5 animate-pulse rounded bg-foreground/10" />
        <div className="h-3 w-11/12 animate-pulse rounded bg-foreground/5" />
        <div className="h-3 w-4/5 animate-pulse rounded bg-foreground/5" />
      </div>
    </div>
  );
}

function Actions({
  diagnosis,
  view,
  baseBranch,
  onChooseFlavor,
}: {
  diagnosis: BuildDiagnosis;
  view: BuildView;
  baseBranch: string;
  onChooseFlavor: (() => void) | null;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { job } = view;
  const rebuild = useRebuild(job.id);
  const fix = useBuildFixSession(job.id);
  const aiRetry = useAiRetryBuild(job.id);
  const [running, setRunning] = useState<string | null>(null);
  const [queued, setQueued] = useState(false);
  // "Fix on <base>" for a plain build: a patch shown here first. A preview's fix goes to Cockpit.
  const [quick, setQuick] = useState(() => hasQuickFixInState(job.state));
  const isPreview = previewItemsOfState(job.state).length > 0;

  const keyOf = (a: BuildAction) => `${a.kind}:${a.mr?.iid ?? ''}`;
  const busy = rebuild.isPending || fix.isPending || aiRetry.isPending;
  const error = rebuild.error ?? fix.error ?? aiRetry.error;

  const run = (a: BuildAction) => {
    setRunning(keyOf(a));
    setQueued(false);
    switch (a.kind) {
      case 'retry':
      case 'rebuild_without_mr':
        rebuild.mutate(a.kind === 'retry' || !a.mr ? null : [a.mr.iid], {
          onSuccess: () => setQueued(true),
        });
        break;
      case 'fix_on_base':
        if (!isPreview && !job.parentJobId) {
          setQuick(true);
          break;
        }
        fix.mutate(null, {
          onSuccess: (r) => void navigate(sessionHref({ id: r.sessionId, ...r })),
        });
        break;
      case 'fix_in_mr':
        fix.mutate(a.kind === 'fix_in_mr' ? (a.mr?.iid ?? null) : null, {
          onSuccess: (r) => void navigate(sessionHref({ id: r.sessionId, ...r })),
        });
        break;
      case 'choose_flavor':
        onChooseFlavor?.();
        break;
      case 'upload_signing':
        document
          .getElementById(signingAnchor(job.id))
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        break;
      case 'open_mr':
        if (a.mr) void navigate(`/mrs/${encodeURIComponent(job.repoId)}/${a.mr.iid}`);
        break;
      case 'open_settings':
        void navigate('/settings#repos');
        break;
      case 'ai_retry':
        aiRetry.mutate(undefined, { onSuccess: () => setQueued(true) });
        break;
    }
  };

  const shown = diagnosis.actions.filter((a) => a.kind !== 'choose_flavor' || onChooseFlavor);

  return (
    <div className="grid gap-2">
      <SectionLabel>{t('builds.diagnose.actions')}</SectionLabel>
      <ul className="grid gap-2 sm:grid-cols-2">
        {shown.map((a) => (
          <li
            key={keyOf(a)}
            className={cn(
              'grid content-start gap-1.5 rounded-control border p-2.5',
              a.primary ? 'border-foreground/70 bg-background' : 'border-hairline bg-background/60',
            )}
          >
            <Button
              size="sm"
              variant={a.primary ? 'default' : 'outline'}
              className="justify-self-start"
              disabled={busy}
              onClick={() => run(a)}
            >
              {busy && running === keyOf(a) ? (
                <Spinner className="size-3.5" aria-hidden />
              ) : (
                <ArrowRight className="size-3.5" aria-hidden />
              )}
              {t(`builds.diagnose.action.${a.kind}`, { iid: a.mr?.iid ?? '', base: baseBranch })}
            </Button>
            <Markdown
              source={a.why || t(`builds.diagnose.why.${a.kind}`)}
              className={`text-xs leading-snug text-muted-foreground ${CODE_HL} [&_p]:m-0`}
            />
          </li>
        ))}
      </ul>
      {quick && <QuickFix job={job} baseBranch={baseBranch} onClose={() => setQuick(false)} />}
      {queued && (
        <p className="flex items-center gap-1.5 text-xs text-success" role="status">
          <Check className="size-3.5" aria-hidden /> {t('builds.diagnose.queued')}
        </p>
      )}
      {error && (
        <p className="text-xs text-destructive">
          {error instanceof ApiError && error.code === 'no_workspace'
            ? t('builds.diagnose.noWorkspace')
            : error instanceof ApiError && error.code === 'ai_fix_too_big'
              ? t('builds.diagnose.tooBig')
              : describeError(error)}
        </p>
      )}
    </div>
  );
}

function AskMore({
  jobId,
  repo,
  kept,
}: {
  jobId: string;
  repo: string;
  /** The turns kept on the job, shown again after a reload. */
  kept: BuildChatTurn[];
}) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-2 border-t border-primary/15 pt-3">
      <SectionLabel>{t('builds.diagnose.ask.title')}</SectionLabel>
      <BuildChatThread jobId={jobId} repo={repo} kept={kept} />
    </div>
  );
}
