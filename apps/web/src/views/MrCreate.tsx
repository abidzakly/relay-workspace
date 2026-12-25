import { AiInfo } from '@/components/AiInfo';
import { CardLinkDialog } from '@/components/cardLink/CardLinkDialog';
import { SurfaceAgentSwitch } from '@/components/agent/SurfaceAgentSwitch';
import { RunBranchButton } from '@/components/runBranch/RunBranchButton';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  CheckCircle2,
  ExternalLink,
  GitPullRequestCreate,
  Layers,
  ShieldAlert,
  Smartphone,
  Sparkles,
  TriangleAlert,
  Wand2,
  X,
  Link2,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  MR_CHAT_MAX_HISTORY,
  MR_CHAT_MAX_MESSAGE,
  type AiGeneratedBy,
  type ChatFileRef,
  type MrChatMessage,
  MrSquashConflictSchema,
  type MrCreatePreview,
  type MrCreateRequest,
  type MrCreateResult,
  type MrSquashConflict,
  type MrSquashMode,
  type MrSummaryOutput,
} from '@relay/shared';
import { useTranslation } from 'react-i18next';
import { CommitList } from '@/components/mr/CommitList';
import { SquashChoiceDialog } from '@/components/mr/SquashChoiceDialog';
import { NextBranches } from '@/components/mr/NextBranches';
import { Badge } from '@/components/Badge';
import { GeneratedBy } from '@/components/GeneratedBy';
import { Stamp } from '@/components/Stamp';
import { MicButton } from '@/components/MicButton';
import { Composer } from '@/components/composer/Composer';
import { MarkAgainScope } from '@/components/chat/markAgainScope';
import { SentMessage } from '@/components/chat/SentMessage';
import { ImageAgentHint, useImageGuard } from '@/components/chat/ImageAgentGuard';
import type { AttachFile } from '@/cockpit/attachments';
import { useAgentPin } from '@/lib/agentPin';
import { uploadChatFilesWithMarks } from '@/lib/chatFilesApi';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { MrReviseDialog } from '@/components/mr/MrReviseDialog';
import { DirtyTreePanel } from '@/cockpit/DirtyTreePanel';
import { ApiError, describeError } from '@/lib/api';
import { useApplyWrite, usePreviewWrite } from '@/lib/cardApi';
import { deckPath } from '@/lib/deckApi';
import {
  mrCreatePath,
  useCreateMr,
  useMrChat,
  useMrCreatePreview,
  useMrSummary,
} from '@/lib/mrCreateApi';
import { useSettings } from '@/lib/settingsApi';
import { useWorkspaces } from '@/lib/cockpitApi';
import { useIntegrity } from '@/lib/workflowApi';
import { safeHref } from '@/lib/utils';
import { MrSteps } from '@/testBench/MrSteps';
import type { SkipReviewState } from '@/review/deck/SkipReviewDialog';
import { PageTitle } from '@/components/PageTitle';
import { Spinner } from '@/components/loading';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </div>
  );
}

/** Stack picture: this MR on top of its parents (parent at the bottom), merge one at a time. */
function StackPicture({ p }: { p: MrCreatePreview }) {
  const { t } = useTranslation();
  if (p.parents.length === 0) return null;
  const rows = [
    { label: p.branch, iid: null as number | null, self: true },
    ...[...p.parents].reverse().map((x) => ({ label: x.branch, iid: x.iid, self: false })),
  ];
  return (
    <div className="grid gap-1.5 rounded-xl border border-dashed p-3">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Layers className="size-3.5" aria-hidden /> {t('mrCreate.stack.title')}
      </p>
      <ol className="grid gap-1">
        {rows.map((r, i) => (
          <li key={r.label} className="flex min-w-0 items-center gap-2 text-sm">
            <Badge variant={r.self ? 'warning' : 'outline'}>#{rows.length - i}</Badge>
            <span className="truncate font-mono text-xs">{r.label}</span>
            {r.self ? (
              <span className="text-xs text-muted-foreground">{t('mrCreate.stack.thisMr')}</span>
            ) : r.iid !== null ? (
              <Link
                to={`/mrs/${encodeURIComponent(p.repoId)}/${r.iid}`}
                title={t('mrCreate.stack.openTitle', { iid: r.iid })}
                className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
              >
                {t('mrCreate.stack.open', { iid: r.iid })}
              </Link>
            ) : (
              <Link
                to={mrCreatePath(p.repoId, r.label)}
                title={t('mrCreate.stack.createTitle', { branch: r.label })}
                className="inline-flex items-center gap-1 text-xs text-destructive underline underline-offset-2"
              >
                {t('mrCreate.squash.noMr')}
                <GitPullRequestCreate className="size-3" aria-hidden />
              </Link>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function SetCardComplete({ cardId }: { cardId: string }) {
  const { t } = useTranslation();
  const preview = usePreviewWrite();
  const apply = useApplyWrite();
  const done = apply.isSuccess;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="outline"
        disabled={preview.isPending || apply.isPending || done}
        onClick={() =>
          preview.mutate(
            { kind: 'status', cardId, to: 'Completed' },
            {
              onSuccess: (p) =>
                apply.mutate({
                  request: { kind: 'status', cardId, to: 'Completed' },
                  confirmToken: p.confirmToken,
                }),
            },
          )
        }
      >
        {(preview.isPending || apply.isPending) && <Spinner className="size-4" />}
        {done && <Check aria-hidden />}
        {done
          ? t('mrCreate.created.cardDone', { status: apply.data?.after ?? 'Completed' })
          : t('mrCreate.created.setCard', { status: 'Completed' })}
      </Button>
      {(preview.error || apply.error) && (
        <span className="text-xs text-destructive">
          {describeError(preview.error ?? apply.error)}
        </span>
      )}
    </div>
  );
}

function Created({
  r,
  cardId,
  at,
}: {
  r: MrCreateResult;
  cardId: string | null;
  /** When Create MR was pressed. */
  at: number;
}) {
  const { t } = useTranslation();
  const href = safeHref(r.webUrl);
  return (
    <Alert variant={r.dryRun ? 'warning' : 'success'}>
      <AlertTitle className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span>
          {r.dryRun
            ? t('mrCreate.created.dryRun')
            : r.existed
              ? t('mrCreate.created.existed')
              : t('mrCreate.created.created', { iid: r.iid ?? '?' })}
        </span>
        <Stamp at={at} className="font-normal tracking-normal normal-case" />
      </AlertTitle>
      <AlertDescription className="grid gap-2">
        <span>{t('mrCreate.created.audit', { id: r.auditId })}</span>
        {href && (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 underline"
          >
            {t('mrCreate.created.openGitlab')} <ExternalLink className="size-3" aria-hidden />
          </a>
        )}
        {r.notion?.outcome === 'updated' && (
          <span className="inline-flex items-center gap-1 text-sm text-success">
            <Check className="size-3.5" aria-hidden />
            {t('mrCreate.created.notionSet', { status: r.notion.status ?? 'Completed' })}
          </span>
        )}
        {r.notion?.outcome === 'already_completed' && (
          <span className="text-sm text-muted-foreground">
            {t('mrCreate.created.notionAlready', { status: r.notion.status ?? 'Completed' })}
          </span>
        )}
        {r.notion?.outcome === 'failed' && (
          <span className="text-xs text-destructive">
            {t('mrCreate.created.notionFailed')} {r.notion.error}
          </span>
        )}
        {!r.dryRun &&
          cardId &&
          r.notion?.outcome !== 'updated' &&
          r.notion?.outcome !== 'already_completed' && <SetCardComplete cardId={cardId} />}
      </AlertDescription>
    </Alert>
  );
}

/** One-tap integrity gate: `flutter pub get && dart analyze lib/` in the repo's workspace. */
function IntegrityGate({ wsId, wsName }: { wsId: string; wsName: string }) {
  const { t } = useTranslation();
  const check = useIntegrity(wsId);
  return (
    <section className="grid gap-2 rounded-surface border p-4">
      <div className="flex items-center gap-2">
        <p className="text-sm font-medium">{t('mrCreate.integrity.title')}</p>
        <span className="text-xs text-muted-foreground">
          {t('mrCreate.integrity.workspace', { name: wsName })}
        </span>
        <Button
          size="sm"
          variant="outline"
          className="ml-auto"
          disabled={check.isPending}
          onClick={() => check.mutate()}
        >
          {check.isPending && <Spinner className="size-4" />}
          {check.data ? t('mrCreate.integrity.recheck') : t('mrCreate.integrity.check')}
        </Button>
      </div>
      {check.error && <p className="text-xs text-destructive">{describeError(check.error)}</p>}
      {check.data && (
        <ul className="grid gap-1.5">
          {check.data.steps.map((st) => (
            <li key={st.name}>
              <details className="rounded-lg bg-muted/40 px-3 py-2">
                <summary
                  className={`cursor-pointer text-sm ${st.ok ? 'text-success' : 'text-destructive'}`}
                >
                  {st.ok ? (
                    <Check aria-hidden className="mr-1 inline size-3.5" />
                  ) : (
                    <X aria-hidden className="mr-1 inline size-3.5" />
                  )}{' '}
                  <span className="font-mono text-xs wrap-anywhere">{st.name}</span>{' '}
                  <span className="text-xs text-muted-foreground">
                    {Math.round(st.durationMs / 1000)} s
                  </span>
                </summary>
                <pre className="mt-2 max-h-48 overflow-auto font-mono text-2xs whitespace-pre-wrap">
                  {st.tail || '—'}
                </pre>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

type ShownChatMessage = MrChatMessage & { generatedBy?: AiGeneratedBy; at?: number };

/** Follow-up questions about the AI summary. Lives in this component only: gone on reload or a new summary. */
function SummaryChat({
  repo,
  branch,
  summary,
}: {
  repo: string;
  branch: string;
  summary: MrSummaryOutput;
}) {
  const { t } = useTranslation();
  const chat = useMrChat();
  const [messages, setMessages] = useState<ShownChatMessage[]>([]);
  const asked = chat.isPending ? chat.variables.question : null;
  const askedFiles = chat.isPending ? chat.variables.files : undefined;
  const [pick] = useAgentPin('mrCreate');
  const guard = useImageGuard();
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<unknown>(null);

  /** Saves the files in Relay, then asks; `done` clears the box once answered (a failed ask keeps the text). */
  const send = (body: string, done: () => void, attached: readonly AttachFile[]) => {
    if (chat.isPending || uploading) return;
    guard.send(pick?.kind, attached, (choice) => {
      void (async () => {
        setUploadError(null);
        let question = choice.notes ? `${body}\n\n${choice.notes}` : body;
        let files: ChatFileRef[] = [];
        if (attached.length) {
          setUploading(true);
          try {
            // Marked images add their marked copy, and the marks' legend goes under the text.
            ({ text: question, files } = await uploadChatFilesWithMarks(question, attached));
          } catch (e) {
            setUploadError(e);
            return;
          } finally {
            setUploading(false);
          }
        }
        const askedAt = Date.now();
        chat.mutate(
          {
            repo,
            branch,
            summary,
            history: messages.slice(-MR_CHAT_MAX_HISTORY).map((m) => ({
              role: m.role,
              text: m.text.slice(0, MR_CHAT_MAX_MESSAGE),
              ...(m.files?.length ? { files: m.files } : {}),
            })),
            question,
            ...(files.length ? { files } : {}),
            ...(choice.skipImages ? { skipImages: true } : {}),
            ...(choice.agent ? { agent: choice.agent } : {}),
          },
          {
            onSuccess: ({ answer, generatedBy }) => {
              setMessages((prev) => [
                ...prev,
                { role: 'user', text: question, at: askedAt, ...(files.length ? { files } : {}) },
                { role: 'assistant', text: answer, generatedBy },
              ]);
              done();
            },
          },
        );
      })();
    });
  };
  const shown: ShownChatMessage[] = asked
    ? [
        ...messages,
        {
          role: 'user',
          text: asked,
          at: chat.submittedAt,
          ...(askedFiles?.length ? { files: askedFiles } : {}),
        },
      ]
    : messages;

  return (
    <MarkAgainScope>
      <div className="grid gap-2 border-t pt-3">
        <p className="text-xs font-medium text-muted-foreground">{t('mrCreate.chat.title')}</p>
        {(shown.length > 0 || chat.isPending) && (
          <ul className="grid gap-2" aria-live="polite">
            {shown.map((m, i) => (
              <li
                key={i}
                className={
                  m.role === 'user'
                    ? 'grid max-w-[85%] justify-items-end gap-0.5 justify-self-end'
                    : 'min-w-0 leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]'
                }
              >
                {m.role === 'user' ? (
                  <>
                    <SentMessage
                      text={m.text}
                      files={m.files}
                      bubbleClassName="rounded-xl bg-primary/10 px-3 py-2"
                    />
                    <Stamp at={m.at} />
                  </>
                ) : (
                  m.text
                )}
                {m.generatedBy && <GeneratedBy by={m.generatedBy} className="mt-1" />}
              </li>
            ))}
            {chat.isPending && (
              <li className="flex items-center gap-2 text-muted-foreground">
                <Spinner className="size-4" /> {t('mrCreate.chat.thinking')}
              </li>
            )}
          </ul>
        )}
        {chat.error && <p className="text-xs text-destructive">{describeError(chat.error)}</p>}
        <SurfaceAgentSwitch surface="mrCreate" side="top" />
        <Composer
          repo={repo}
          fileInsert="path"
          files="local"
          maxLength={MR_CHAT_MAX_MESSAGE}
          placeholder={t('mrCreate.chat.placeholder')}
          submitLabel={t('mrCreate.chat.send')}
          pending={chat.isPending || uploading}
          error={uploadError}
          onSubmit={send}
          belowBox={(attached) => <ImageAgentHint agent={pick?.kind} files={attached} />}
          tools={(append) => <MicButton onText={append} />}
        />
        {guard.dialog}
      </div>
    </MarkAgainScope>
  );
}

/** The squash met branches built on this one: the dialog's data, or null for any other error. */
function squashConflictOf(e: unknown): MrSquashConflict | null {
  if (!(e instanceof ApiError)) return null;
  if (e.code !== 'squash_has_children' && e.code !== 'restack_blocked') return null;
  const d = MrSquashConflictSchema.safeParse(e.details);
  return d.success ? d.data : null;
}

/** `/mr-create/:repo?branch=`: confirmation screen of "Create MR". */
export function MrCreate() {
  const { repo = '' } = useParams();
  const [search] = useSearchParams();
  // A fresh page per branch: "Up next" links here with another branch, and the sent MR must not carry over.
  return <MrCreatePage key={`${repo}:${search.get('branch') ?? ''}`} />;
}

function MrCreatePage() {
  const { repo = '' } = useParams();
  const [search] = useSearchParams();
  const { pathname, key: locationKey, state: locationState } = useLocation();
  // "Skip review" in the deck opens this page with the skip and its reason already filled in.
  const skipFromDeck = (locationState as Partial<SkipReviewState> | null)?.skipReviewReason;
  const navigate = useNavigate();
  const branch = search.get('branch') ?? '';
  const q = useMrCreatePreview(repo, branch);
  const create = useCreateMr();
  const summary = useMrSummary();
  const settings = useSettings();
  const [skip, setSkip] = useState(typeof skipFromDeck === 'string');
  const workspaces = useWorkspaces();
  const repoWs = (workspaces.data ?? []).find((w) => w.repoId === repo) ?? null;
  const [reason, setReason] = useState(typeof skipFromDeck === 'string' ? skipFromDeck : '');
  const [skipTest, setSkipTest] = useState(false);
  const [testReason, setTestReason] = useState('');
  const [proposing, setProposing] = useState(false);
  const [linking, setLinking] = useState(false);
  const [showCommits, setShowCommits] = useState(false);
  /** Kept while the user's choice runs, so the dialog shows its progress instead of closing. */
  const [conflict, setConflict] = useState<MrSquashConflict | null>(null);
  const { t: tr } = useTranslation();

  if (!repo || !branch) {
    return <Alert variant="destructive">{tr('mrCreate.page.invalid')}</Alert>;
  }
  // Opened directly (a notification, a new tab) there is no app page to return to.
  const back = (
    <button
      type="button"
      className="rv-icon-btn"
      aria-label={tr('mrCreate.page.back')}
      onClick={() => void (locationKey === 'default' ? navigate('/overview') : navigate(-1))}
    >
      <ArrowLeft className="size-4" />
    </button>
  );
  if (q.isPending)
    return (
      <div className="mx-auto flex max-w-2xl items-center gap-2 p-4 text-sm text-muted-foreground">
        {back}
        <Spinner className="size-4" /> {tr('mrCreate.page.checking')}
      </div>
    );
  if (q.error)
    return (
      <div className="mx-auto grid max-w-2xl gap-3 p-4">
        {back}
        <Alert variant="destructive">
          <AlertTitle>{tr('mrCreate.page.failed')}</AlertTitle>
          <AlertDescription>{describeError(q.error)}</AlertDescription>
        </Alert>
      </div>
    );

  const p = q.data;
  const t = p.template;
  const dryRun = settings.data?.dryRun === true;
  const reviewOk = p.deckCompleted || (skip && reason.trim().length >= 3);
  const testOk = !p.testRequired || p.testOk || (skipTest && testReason.trim().length >= 3);
  const dirty = p.workspace?.dirty ?? [];
  // Create squashes in the workspace, which refuses uncommitted changes to tracked files (untracked ones are left out).
  const trackedDirty = dirty.some((d) => d.code !== '??');
  const canCreate =
    !trackedDirty &&
    !p.blocked &&
    p.existingMrIid === null &&
    reviewOk &&
    testOk &&
    !create.isPending &&
    !create.data;
  const deck = deckPath({ kind: 'compare', repoId: repo, from: t.targetBranch, to: branch });
  const bench = `/test-bench/${encodeURIComponent(repo)}?branch=${encodeURIComponent(branch)}`;
  const deckState = { from: `${pathname}?branch=${encodeURIComponent(branch)}`, popOnBack: true };
  const submit = (squash?: Exclude<MrSquashMode, 'squash'>) => {
    const body: MrCreateRequest = {
      repoId: repo,
      branch,
      ...(!p.deckCompleted && skip ? { skipReviewReason: reason.trim() } : {}),
      ...(p.testRequired && !p.testOk && skipTest ? { skipTestReason: testReason.trim() } : {}),
      ...(squash ? { squash } : {}),
    };
    create.mutate(body, {
      onSuccess: () => setConflict(null),
      onError: (e) => {
        // The squash met branches built on this one: ask what to do instead of showing the raw error.
        setConflict(squashConflictOf(e));
        // The tree changed after the preview was read: show the changes panel instead of the raw error.
        if (e instanceof ApiError && e.code === 'dirty') void q.refetch();
      },
    });
  };
  // `parents` is parent first (closest to the base first): open the deepest branch that still needs an MR.
  const deepestWithoutMr = p.parents.find((x) => x.iid === null)?.branch ?? null;
  const choosing = create.isPending ? (create.variables?.squash ?? null) : null;

  return (
    <div className="mx-auto grid w-full max-w-2xl min-w-0 gap-4 p-1 sm:p-4">
      <header className="flex min-w-0 items-end gap-2">
        {back}
        <div className="min-w-0 flex-1">
          <PageTitle>{tr('mrCreate.page.title')}</PageTitle>
          <p className="truncate font-mono text-xs text-muted-foreground">{branch}</p>
        </div>
        <RunBranchButton repo={repo} branch={branch} />
        {p.existingMrIid === null && !create.data && (
          <button
            type="button"
            onClick={() => setProposing(true)}
            aria-label={tr('mrCreate.page.proposeAria')}
            title={tr('mrCreate.page.proposeTitle')}
            className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-hairline px-3 text-sm font-medium transition-[background-color,transform] duration-150 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none active:scale-[0.97]"
          >
            <Wand2 className="size-4" aria-hidden />
            <span className="hidden sm:inline">{tr('mrCreate.page.propose')}</span>
          </button>
        )}
      </header>
      <MrReviseDialog
        repo={repo}
        iid={null}
        branch={branch}
        open={proposing}
        onClose={() => setProposing(false)}
      />

      {p.existingMrIid === null && (
        <MrSteps
          steps={[
            ...(p.testRequired
              ? [
                  {
                    label: tr('mrCreate.steps.test'),
                    state: p.testOk ? ('done' as const) : ('current' as const),
                    to: bench,
                  },
                ]
              : []),
            {
              label: tr('mrCreate.steps.deck'),
              state: p.deckCompleted
                ? ('done' as const)
                : !p.testRequired || p.testOk
                  ? ('current' as const)
                  : ('todo' as const),
              to: deck,
            },
            {
              label: tr('mrCreate.steps.create'),
              state:
                p.deckCompleted && (!p.testRequired || p.testOk)
                  ? ('current' as const)
                  : ('todo' as const),
            },
          ]}
        />
      )}

      {p.existingMrIid !== null && (
        <Alert>
          <AlertTitle>{tr('mrCreate.page.existing', { iid: p.existingMrIid })}</AlertTitle>
          <AlertDescription>
            <Link to={`/mrs/${repo}/${p.existingMrIid}`} className="underline">
              {tr('mrCreate.page.openMr')}
            </Link>
          </AlertDescription>
        </Alert>
      )}

      <section className="grid gap-2 rounded-surface border bg-card p-4">
        <Field label={tr('mrCreate.fields.fromInto')}>
          <span className="font-mono text-xs [overflow-wrap:anywhere]">
            {t.sourceBranch} → {t.targetBranch}
          </span>
        </Field>
        <Field label={tr('mrCreate.fields.title')}>
          <span className="font-mono text-xs [overflow-wrap:anywhere]">{t.title}</span>
        </Field>
        <Field label={tr('mrCreate.fields.description')}>
          {t.description ? (
            <a
              href={safeHref(t.description) ?? undefined}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs underline"
            >
              {t.description}
            </a>
          ) : (
            <span className="text-destructive">{tr('mrCreate.fields.noNotion')}</span>
          )}
        </Field>
        <Field label={tr('mrCreate.fields.assignee')}>
          {t.assignee ? (
            `@${t.assignee}`
          ) : (
            <span className="text-destructive">{tr('mrCreate.fields.notSet')}</span>
          )}
        </Field>
        <Field label={tr('mrCreate.fields.reviewer')}>
          {t.reviewers.map((r) => `@${r}`).join(', ') || '—'}
        </Field>
        <Field label={tr('mrCreate.fields.mergeOptions')}>
          <span className="flex flex-wrap gap-1.5">
            <Badge variant="success">
              <Check aria-hidden />
              {tr('mrCreate.fields.deleteSource')}
            </Badge>
            <Badge variant="outline">
              <X aria-hidden />
              {tr('mrCreate.fields.squash')}
            </Badge>
            <Badge variant="outline">{tr('mrCreate.fields.notDraft')}</Badge>
          </span>
        </Field>
        <Field label={tr('mrCreate.commits.field')}>
          <button
            type="button"
            onClick={() => setShowCommits((v) => !v)}
            aria-expanded={showCommits}
            aria-controls="mr-create-commits"
            title={
              showCommits
                ? tr('mrCreate.commits.hide')
                : tr('mrCreate.commits.show', { count: p.commitCount })
            }
            className="inline-flex items-center gap-1 rounded-full transition-transform duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-[0.97]"
          >
            <Badge variant="outline" className="cursor-pointer hover:bg-accent">
              {p.commitCount}
              <ChevronDown
                aria-hidden
                className={`transition-transform duration-150 ${showCommits ? 'rotate-180' : ''}`}
              />
            </Badge>
            <span className="sr-only">
              {showCommits
                ? tr('mrCreate.commits.hide')
                : tr('mrCreate.commits.show', { count: p.commitCount })}
            </span>
          </button>
          {showCommits && (
            <div id="mr-create-commits" className="mt-2 rounded-xl bg-muted/50 p-3">
              <CommitList commits={p.commits} total={p.commitCount} />
            </div>
          )}
        </Field>
        {p.card && <Field label={tr('mrCreate.fields.card')}>{p.card.title}</Field>}
      </section>

      {p.warnings.length > 0 && (
        <div className="grid gap-1.5">
          {p.warnings.map((w) => {
            const blocking = w.code === 'parent_without_mr' || w.code === 'no_notion_url';
            const Icon = w.code === 'parent_without_mr' ? ShieldAlert : TriangleAlert;
            return (
              <Alert
                key={w.code}
                variant={blocking ? 'destructive' : 'warning'}
                className="flex items-start gap-2"
              >
                <Icon
                  className={`mt-0.5 size-4 shrink-0 ${blocking ? '' : 'text-warning'}`}
                  aria-hidden
                />
                <AlertDescription className="min-w-0 flex-1">
                  {tr(`mrCreate.warnings.${w.code}`, {
                    branches: p.parents
                      .filter((x) => x.iid === null)
                      .map((x) => x.branch)
                      .join(', '),
                    mrs: p.parents
                      .filter((x) => x.iid !== null)
                      .map((x) => `!${x.iid}`)
                      .join(', '),
                  })}
                </AlertDescription>
                {w.code === 'parent_without_mr' && deepestWithoutMr && (
                  <Button asChild size="sm" variant="outline" className="-my-1 shrink-0">
                    <Link to={mrCreatePath(repo, deepestWithoutMr)}>
                      <GitPullRequestCreate className="size-3.5" aria-hidden />{' '}
                      {tr('mrCreate.warnings.createParent')}
                    </Link>
                  </Button>
                )}
                {w.code === 'no_notion_url' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="-my-1 shrink-0"
                    onClick={() => setLinking(true)}
                  >
                    <Link2 className="size-3.5" aria-hidden /> {tr('mrCreate.warnings.linkCard')}
                  </Button>
                )}
              </Alert>
            );
          })}
        </div>
      )}
      {linking && <CardLinkDialog repo={repo} branch={branch} onClose={() => setLinking(false)} />}
      <StackPicture p={p} />

      {repoWs && <IntegrityGate wsId={repoWs.id} wsName={repoWs.name} />}

      {p.testRequired && (
        <section className="grid gap-2 rounded-surface border p-4">
          <p className="text-sm font-medium">{tr('mrCreate.test.title')}</p>
          {p.testOk ? (
            <p className="flex items-center gap-2 text-sm text-success">
              <CheckCircle2 className="size-4" /> {tr('mrCreate.test.ok')}
            </p>
          ) : (
            <>
              {p.testStale && <p className="text-sm text-warning">{tr('mrCreate.test.stale')}</p>}
              <Button asChild>
                <Link to={bench}>
                  <Smartphone className="size-4" />{' '}
                  {p.testStale ? tr('mrCreate.test.testNew') : tr('mrCreate.test.testFirst')}
                </Link>
              </Button>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={skipTest}
                  onChange={(e) => setSkipTest(e.target.checked)}
                />
                {tr('mrCreate.test.skip')}
              </label>
              {skipTest && (
                <Textarea
                  value={testReason}
                  onChange={(e) => setTestReason(e.target.value)}
                  placeholder={tr('mrCreate.test.skipPlaceholder')}
                  className="min-h-16"
                  maxLength={500}
                />
              )}
            </>
          )}
        </section>
      )}

      <section className="grid gap-2 rounded-surface border p-4">
        <p className="text-sm font-medium">{tr('mrCreate.review.title')}</p>
        {p.deckCompleted ? (
          <p className="flex items-center gap-2 text-sm text-success">
            <CheckCircle2 className="size-4" /> {tr('mrCreate.review.done')}
          </p>
        ) : (
          <>
            {p.deckStale && <p className="text-sm text-warning">{tr('mrCreate.review.stale')}</p>}
            <Button asChild>
              <Link to={deck} state={deckState}>
                <Layers className="size-4" />{' '}
                {p.deckStale ? tr('mrCreate.review.reviewNew') : tr('mrCreate.review.reviewFirst')}
              </Link>
            </Button>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} />
              {tr('mrCreate.review.skip')}
            </label>
            {skip && (
              <Textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={tr('mrCreate.review.skipPlaceholder')}
                className="min-h-16"
                maxLength={500}
              />
            )}
          </>
        )}
      </section>

      <section className="grid gap-2">
        <div className="flex items-center gap-1 justify-self-start">
          <Button
            variant="ghost"
            disabled={summary.isPending}
            onClick={() => summary.mutate({ repo, branch })}
          >
            {summary.isPending ? <Spinner className="size-4" /> : <Sparkles className="size-4" />}
            {tr('mrCreate.page.aiSummary')}
          </Button>
          <AiInfo feature={['mr-summary', 'mr-chat']} />
        </div>
        {summary.error && (
          <p className="text-xs text-destructive">{describeError(summary.error)}</p>
        )}
        {summary.data && (
          <div className="grid gap-2 rounded-xl bg-muted/50 p-3 text-sm">
            <p>{summary.data.summary}</p>
            <ul className="list-disc pl-5">
              {summary.data.bullets.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
            {summary.data.risks.length > 0 && (
              <ul className="list-disc pl-5 text-warning">
                {summary.data.risks.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            )}
            <GeneratedBy by={summary.data.generatedBy} />
            <SummaryChat
              key={JSON.stringify(summary.data)}
              repo={repo}
              branch={branch}
              summary={summary.data}
            />
          </div>
        )}
      </section>

      {p.workspace && dirty.length > 0 && !create.data && (
        <DirtyTreePanel
          key={p.workspace.workspaceId}
          purpose="mr"
          workspaceId={p.workspace.workspaceId}
          lastCommit={p.workspace.lastCommit}
          disabled={create.isPending}
          onCleared={() => {
            create.reset();
            void q.refetch();
          }}
        />
      )}
      {dirty.length > 0 && !trackedDirty && (
        <p className="text-xs text-muted-foreground">{tr('mrCreate.page.untrackedOnly')}</p>
      )}

      {dryRun && (
        <Alert variant="warning">
          <AlertTitle>{tr('mrCreate.page.dryRunTitle')}</AlertTitle>
          <AlertDescription>{tr('mrCreate.page.dryRunBody')}</AlertDescription>
        </Alert>
      )}
      <Button
        size="lg"
        className="h-12 rounded-surface"
        disabled={!canCreate}
        onClick={() => submit()}
      >
        {create.isPending ? (
          <Spinner className="size-4" />
        ) : (
          <GitPullRequestCreate className="size-4" />
        )}
        {dryRun ? tr('mrCreate.page.simulate') : tr('mrCreate.page.create')}
      </Button>
      {create.error &&
        !conflict &&
        !(create.error instanceof ApiError && create.error.code === 'dirty' && trackedDirty) && (
          <p className="text-sm text-destructive wrap-anywhere">{describeError(create.error)}</p>
        )}
      <SquashChoiceDialog
        conflict={conflict}
        commitCount={p.commitCount}
        pending={choosing}
        onChoose={(mode) => submit(mode)}
        onClose={() => setConflict(null)}
      />
      {create.data && (
        <Created r={create.data} cardId={p.card?.id ?? null} at={create.submittedAt} />
      )}
      {create.data && <NextBranches repo={repo} after={branch} />}
    </div>
  );
}
