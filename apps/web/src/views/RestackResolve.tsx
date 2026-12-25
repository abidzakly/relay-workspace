import {
  ArrowLeft,
  Bot,
  Check,
  Copy,
  Eye,
  GitBranch,
  Loader2,
  Pencil,
  RefreshCw,
  TriangleAlert,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingBlock, SkeletonFiles } from '@/components/loading';
import { Link, useParams } from 'react-router';
import { DiffSlice } from '@/components/mr/history/DiffSlice';
import { RestackAiDialog } from '@/components/mr/RestackAiDialog';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Textarea } from '@/components/ui/textarea';
import { describeError } from '@/lib/api';
import { useMrDetail } from '@/lib/mrApi';
import {
  useRestackFile,
  useRestackManual,
  useRestackWithAi,
  type RestackManualState,
} from '@/lib/stackRestackApi';
import { diffFileFromTexts } from '@/review/textDiff';
import { toastCopied } from '@/components/toast';

/**
 * Resolve a restack by hand. The rebase of this MR's own commits onto its parent's new head (or the target branch,
 * once that parent merged) runs in a separate worktree on the Mac and stops on each conflicting commit. Per file:
 * take the parent's side, take this MR's side, or edit the merged text. Continue to the next commit; push at the end.
 * Before the push, `dart analyze` checks the result: new errors block it until they are fixed and committed.
 */
export function RestackResolve() {
  const { t } = useTranslation();
  const params = useParams();
  const repo = params.repo ?? '';
  const iid = Number(params.iid);
  const detail = useMrDetail(repo, iid);
  // A child whose parent moved is restacked; any other MR resolves its merge conflicts with the target.
  const conflictsMode = detail.data ? !detail.data.mr.stack?.parentMoved : false;
  const label = conflictsMode
    ? {
        eyebrow: t('mrDetail.restack.resolve.conflicts.eyebrow'),
        title: t('mrDetail.restack.resolve.conflicts.title', { mr: `!${iid}` }),
        intro: t('mrDetail.restack.resolve.conflicts.intro'),
        aiTitle: t('mrDetail.restack.resolve.conflicts.aiTitle'),
        aiIntro: t('mrDetail.restack.resolve.conflicts.aiIntro'),
      }
    : {
        eyebrow: t('mrDetail.restack.resolve.eyebrow'),
        title: t('mrDetail.restack.resolve.title', { mr: `!${iid}` }),
        intro: t('mrDetail.restack.resolve.intro'),
        aiTitle: t('mrDetail.restack.aiConfirmTitle'),
        aiIntro: t('mrDetail.restack.aiIntro'),
      };
  const { state, loading, error, step } = useRestackManual(repo, iid);
  const ai = useRestackWithAi(repo, iid);
  const { confirm, confirmDialog } = useConfirm();
  const [open, setOpen] = useState<{ file: string; mode: 'view' | 'edit' } | null>(null);
  const [rev, setRev] = useState(0);
  const [aiOpen, setAiOpen] = useState(false);

  const busy = step.isPending;
  const act = (a: Parameters<typeof step.mutate>[0]) =>
    step.mutate(a, {
      onSuccess: () => {
        setRev((r) => r + 1);
        if (a.action !== 'show' && a.action !== 'save') setOpen(null);
      },
    });

  const risks = (
    <ul className="grid list-disc gap-1 pl-5 text-sm">
      <li>{t('mrDetail.restack.risk.rewrite')}</li>
      <li>{t('mrDetail.restack.risk.approval')}</li>
      <li>{t('mrDetail.restack.risk.others')}</li>
    </ul>
  );

  const onPush = async () => {
    const ok = await confirm({
      title: t('mrDetail.restack.resolve.pushConfirm'),
      description: risks,
      confirmLabel: t('mrDetail.restack.resolve.push'),
    });
    if (ok) act({ action: 'push' });
  };
  const onAbort = async () => {
    const ok = await confirm({
      title: t('mrDetail.restack.resolve.abortConfirm'),
      description: t('mrDetail.restack.resolve.abortHint'),
      confirmLabel: t('mrDetail.restack.resolve.abort'),
      destructive: true,
    });
    if (ok) act({ action: 'abort' });
  };
  // A finished rebase is checked with dart analyze once per head, so the result shows before the push is offered.
  const checkedHead = useRef<string | null>(null);
  const needsCheck =
    state?.state === 'done' && !state.dirty && !state.analysis && !!state.head && !busy;
  useEffect(() => {
    if (!needsCheck || !state?.head || checkedHead.current === state.head) return;
    checkedHead.current = state.head;
    act({ action: 'check' });
  }, [needsCheck, state?.head]);

  const onAi = () => setAiOpen(true);
  const halfDone = !!state && state.state !== 'idle';
  const aiConflicts = [
    ...new Set([...(state?.files ?? []), ...(detail.data?.mr.stack?.restack?.conflicts ?? [])]),
  ];

  const mr = detail.data?.mr;
  const back = `/mrs/${encodeURIComponent(repo)}/${iid}`;
  const err = step.error ?? ai.error ?? error;

  return (
    <div className="mx-auto grid w-full max-w-5xl min-w-0 gap-6 px-4 py-8 sm:px-6">
      <Link
        to={back}
        className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4" />
        {t('mrDetail.restack.resolve.back')}
      </Link>

      <header className="grid gap-1.5">
        <p className="type-micro text-muted-foreground">{label.eyebrow}</p>
        <h1 className="text-2xl font-semibold [overflow-wrap:anywhere]">{label.title}</h1>
        {mr && <p className="text-sm [overflow-wrap:anywhere]">{mr.title}</p>}
        {state?.onto && (
          <p className="flex flex-wrap items-center gap-1.5 font-mono text-xs text-muted-foreground">
            <GitBranch aria-hidden className="size-3.5" />
            {state.branch} → origin/{state.onto}
          </p>
        )}
      </header>

      {err && (
        <p className="text-sm text-destructive [overflow-wrap:anywhere]" role="alert">
          {describeError(err)}
        </p>
      )}

      {loading && (
        <LoadingBlock
          label={t('mrDetail.restack.resolve.loading')}
          skeleton={<SkeletonFiles count={4} />}
        />
      )}

      {state?.state === 'idle' && (
        <section className="grid gap-3 rounded-surface border bg-card p-5">
          <p className="max-w-[65ch] text-sm">{label.intro}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => act({ action: 'start' })} disabled={busy}>
              {busy ? <Loader2 aria-hidden className="animate-spin" /> : <GitBranch aria-hidden />}
              {t('mrDetail.restack.resolve.start')}
            </Button>
            <Button variant="outline" onClick={onAi} disabled={busy || ai.isPending}>
              <Bot aria-hidden />
              {t('mrDetail.restack.aiButton')}
            </Button>
          </div>
        </section>
      )}

      {state?.state === 'conflict' && (
        <Conflict
          target={conflictsMode}
          repo={repo}
          iid={iid}
          state={state}
          open={open}
          setOpen={setOpen}
          rev={rev}
          busy={busy}
          act={act}
        />
      )}

      {state?.state === 'done' && (
        <section className="grid gap-3 rounded-surface border border-success/50 bg-card p-5">
          <p className="flex items-center gap-1.5 font-medium">
            <Check aria-hidden className="size-4 text-success" />
            {t('mrDetail.restack.resolve.doneTitle')}
          </p>
          <p className="max-w-[65ch] text-sm text-muted-foreground">
            {t('mrDetail.restack.resolve.doneHint', { onto: state.onto ?? '' })}
          </p>
          <Analysis state={state} busy={busy} act={act} />
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => void onPush()}
              disabled={busy || state.dirty || state.analysis?.ok === false}
            >
              {busy ? <Loader2 aria-hidden className="animate-spin" /> : <Upload aria-hidden />}
              {t('mrDetail.restack.resolve.push')}
            </Button>
          </div>
        </section>
      )}

      {state?.state === 'pushed' && (
        <section className="grid gap-3 rounded-surface border border-success/50 bg-card p-5">
          <p className="flex items-center gap-1.5 font-medium">
            <Check aria-hidden className="size-4 text-success" />
            {t('mrDetail.restack.resolve.pushed')}
          </p>
          {state.restackedAbove?.status === 'done' && state.restackedAbove.restacked.length > 0 && (
            <p className="text-sm">
              {t('mrDetail.restack.done', { count: state.restackedAbove.restacked.length })}
            </p>
          )}
          {state.restackedAbove?.status === 'conflict' && (
            <p className="text-sm text-destructive">
              {t('mrDetail.restack.conflict', { branch: state.restackedAbove.branch })}
            </p>
          )}
          <Button asChild variant="outline" className="w-fit">
            <Link to={back}>{t('mrDetail.restack.resolve.back')}</Link>
          </Button>
        </section>
      )}

      {state && (state.state === 'conflict' || state.state === 'done') && (
        <footer className="grid gap-3 border-t pt-4">
          {state.path && <WorktreePath path={state.path} />}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={onAi} disabled={busy || ai.isPending}>
              <Bot aria-hidden />
              {t('mrDetail.restack.aiButton')}
            </Button>
            <Button variant="ghost" onClick={() => void onAbort()} disabled={busy}>
              {t('mrDetail.restack.resolve.abort')}
            </Button>
          </div>
        </footer>
      )}
      {confirmDialog}
      <RestackAiDialog
        repo={repo}
        iid={iid}
        ai={ai}
        conflicts={aiConflicts}
        title={label.aiTitle}
        intro={label.aiIntro}
        extra={halfDone ? <p>{t('mrDetail.restack.resolve.aiDrops')}</p> : undefined}
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        // One restack at a time: the agent works in the workspace, so the half-done one here is dropped.
        before={halfDone ? () => step.mutateAsync({ action: 'abort' }) : undefined}
      />
    </div>
  );
}

/** The `dart analyze` check of a finished rebase: its result, and the way to commit fixes made in the worktree. */
function Analysis({
  state,
  busy,
  act,
}: {
  state: RestackManualState;
  busy: boolean;
  act: (a: Parameters<ReturnType<typeof useRestackManual>['step']['mutate']>[0]) => void;
}) {
  const { t } = useTranslation();
  const a = state.analysis;
  return (
    <div className="grid gap-2 rounded-control border p-3">
      {state.dirty ? (
        <p className="text-sm">{t('mrDetail.restack.resolve.analyze.dirty')}</p>
      ) : !a ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          {busy && <Loader2 aria-hidden className="size-4 animate-spin" />}
          {t(
            busy
              ? 'mrDetail.restack.resolve.analyze.running'
              : 'mrDetail.restack.resolve.analyze.notRun',
          )}
        </p>
      ) : a.ok ? (
        <p className="flex items-center gap-1.5 text-sm text-success" role="status">
          <Check aria-hidden className="size-4" />
          {t('mrDetail.restack.resolve.analyze.ok')}
        </p>
      ) : (
        <>
          <p className="flex items-start gap-1.5 text-sm font-medium" role="alert">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
            {t('mrDetail.restack.analyzeErrors', { count: a.errors.length })}
          </p>
          <ul className="grid gap-0.5 font-mono text-xs">
            {a.errors.map((e) => (
              <li key={e} className="[overflow-wrap:anywhere]">
                {e}
              </li>
            ))}
          </ul>
          <p className="max-w-[70ch] text-xs text-muted-foreground">
            {t('mrDetail.restack.resolve.analyze.fixHint')}
          </p>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {state.dirty && (
          <Button size="sm" onClick={() => act({ action: 'commitFix' })} disabled={busy}>
            {busy ? <Loader2 aria-hidden className="animate-spin" /> : <Check aria-hidden />}
            {t('mrDetail.restack.resolve.analyze.commitFix')}
          </Button>
        )}
        {!state.dirty && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => act({ action: 'check' })}
            disabled={busy}
          >
            <RefreshCw aria-hidden />
            {t('mrDetail.restack.resolve.analyze.recheck')}
          </Button>
        )}
      </div>
    </div>
  );
}

function Conflict({
  target,
  repo,
  iid,
  state,
  open,
  setOpen,
  rev,
  busy,
  act,
}: {
  /** Resolving conflicts with the target (not a restack onto a parent). */
  target: boolean;
  repo: string;
  iid: number;
  state: RestackManualState;
  open: { file: string; mode: 'view' | 'edit' } | null;
  setOpen: (o: { file: string; mode: 'view' | 'edit' } | null) => void;
  rev: number;
  busy: boolean;
  act: (a: Parameters<ReturnType<typeof useRestackManual>['step']['mutate']>[0]) => void;
}) {
  const { t } = useTranslation();
  return (
    <section className="grid gap-4 rounded-surface border border-destructive/60 bg-card p-5">
      <div className="grid gap-1">
        <h2 className="text-lg font-semibold">
          {t('mrDetail.restack.conflictFiles', { count: state.files.length })}
        </h2>
        {state.commit && (
          <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
            {state.step
              ? t('mrDetail.restack.resolve.step', { n: state.step.n, of: state.step.of })
              : t('mrDetail.restack.conflictCommit')}{' '}
            <span className="font-mono">{state.commit.sha.slice(0, 8)}</span> {state.commit.subject}
          </p>
        )}
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          {t(
            target ? 'mrDetail.restack.resolve.conflicts.sides' : 'mrDetail.restack.resolve.sides',
            {
              onto: state.onto ?? '',
            },
          )}
        </p>
      </div>

      {state.empty && (
        <div className="grid gap-2 rounded-control border p-3">
          <p className="text-sm">{t('mrDetail.restack.resolve.empty')}</p>
          <Button
            size="sm"
            className="w-fit"
            onClick={() => act({ action: 'skip' })}
            disabled={busy}
          >
            {t('mrDetail.restack.resolve.skip')}
          </Button>
        </div>
      )}

      {state.files.length > 0 && (
        <ul className="grid gap-3">
          {state.files.map((f) => (
            <li key={f} className="grid gap-2 border-b border-hairline pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-mono text-sm" title={f}>
                  {f}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => act({ action: 'take', file: f, side: 'ours' })}
                >
                  {target
                    ? t('mrDetail.restack.resolve.conflicts.takeTarget', { onto: state.onto ?? '' })
                    : t('mrDetail.restack.resolve.takeParent')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => act({ action: 'take', file: f, side: 'theirs' })}
                >
                  {t('mrDetail.restack.resolve.takeMine')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setOpen(
                      open?.file === f && open.mode === 'edit' ? null : { file: f, mode: 'edit' },
                    )
                  }
                >
                  <Pencil aria-hidden />
                  {t('mrDetail.restack.resolve.edit')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setOpen(
                      open?.file === f && open.mode === 'view' ? null : { file: f, mode: 'view' },
                    )
                  }
                >
                  <Eye aria-hidden />
                  {open?.file === f && open.mode === 'view'
                    ? t('mrDetail.restack.resolve.hide')
                    : t('mrDetail.restack.resolve.view')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => act({ action: 'resolved', file: f })}
                  title={t('mrDetail.restack.resolve.markResolvedHint')}
                >
                  {t('mrDetail.restack.resolve.markResolved')}
                </Button>
              </div>
              {open?.file === f && (
                <FilePanel
                  target={target}
                  repo={repo}
                  iid={iid}
                  file={f}
                  mode={open.mode}
                  rev={rev}
                  onto={state.onto ?? ''}
                  busy={busy}
                  onSave={(content) => act({ action: 'save', file: f, content })}
                />
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          onClick={() => act({ action: 'continue' })}
          disabled={busy || state.files.length > 0}
        >
          {busy ? <Loader2 aria-hidden className="animate-spin" /> : <Check aria-hidden />}
          {t('mrDetail.restack.resolve.continue')}
        </Button>
        {state.files.length > 0 && (
          <span className="text-xs text-muted-foreground">
            {t('mrDetail.restack.resolve.left', { count: state.files.length })}
          </span>
        )}
      </div>
    </section>
  );
}

function FilePanel({
  target,
  repo,
  iid,
  file,
  mode,
  rev,
  onto,
  busy,
  onSave,
}: {
  target: boolean;
  repo: string;
  iid: number;
  file: string;
  mode: 'view' | 'edit';
  rev: number;
  onto: string;
  busy: boolean;
  onSave: (content: string) => void;
}) {
  const { t } = useTranslation();
  const q = useRestackFile(repo, iid, file, rev);
  const [text, setText] = useState<string | null>(null);
  const ours = q.data?.ours ?? null;
  const theirs = q.data?.theirs ?? null;
  // The target / parent side on the left, this MR on the right: the Code Reviewer's split diff.
  const diff = useMemo(() => diffFileFromTexts(file, ours, theirs), [file, ours, theirs]);
  if (q.isPending) {
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 aria-hidden className="size-3.5 animate-spin" />
      </p>
    );
  }
  if (q.isError) return <p className="text-xs text-destructive">{describeError(q.error)}</p>;
  const sides = q.data;
  if (mode === 'edit') {
    const value = text ?? sides?.working ?? '';
    return (
      <div className="grid gap-2">
        <p className="text-xs text-muted-foreground">{t('mrDetail.restack.resolve.editHint')}</p>
        <Textarea
          value={value}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          className="min-h-80 font-mono text-xs"
          aria-label={t('mrDetail.restack.resolve.editLabel', { file })}
        />
        <Button size="sm" className="w-fit" disabled={busy} onClick={() => onSave(value)}>
          {t('mrDetail.restack.resolve.save')}
        </Button>
      </div>
    );
  }
  const label = (s: string) => <p className="type-micro text-muted-foreground">{s}</p>;
  return (
    <div className="grid gap-2">
      <div className="grid gap-1 sm:grid-cols-2">
        {label(
          t(
            target
              ? 'mrDetail.restack.resolve.conflicts.targetSide'
              : 'mrDetail.restack.resolve.parentSide',
            { onto },
          ),
        )}
        {label(t('mrDetail.restack.resolve.mineSide'))}
      </div>
      {ours === null && theirs === null ? (
        <p className="text-xs text-muted-foreground">{t('mrDetail.restack.resolve.absent')}</p>
      ) : ours === theirs ? (
        <p className="text-xs text-muted-foreground">{t('mrDetail.restack.resolve.noDiff')}</p>
      ) : (
        <DiffSlice files={[diff]} anchorPrefix={`restack-${iid}`} mode="split" />
      )}
    </div>
  );
}

function WorktreePath({ path }: { path: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <div className="grid gap-1">
      <p className="text-xs text-muted-foreground">{t('mrDetail.restack.resolve.pathHint')}</p>
      <div className="flex min-w-0 items-center gap-2">
        <code
          className="min-w-0 flex-1 truncate rounded-control border bg-muted/40 px-2 py-1 text-xs"
          title={path}
        >
          {path}
        </code>
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            void navigator.clipboard.writeText(path).then(() => {
              setCopied(true);
              toastCopied();
              setTimeout(() => setCopied(false), 1500);
            })
          }
          aria-label={t('mrDetail.restack.resolve.copyPath')}
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        </Button>
      </div>
    </div>
  );
}
