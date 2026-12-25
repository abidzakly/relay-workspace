import { Bot, Check, ChevronUp, Copy, RotateCcw, Sparkles, Wrench } from 'lucide-react';
import { AiInfo } from '@/components/AiInfo';
import { DialogAgentSwitch } from '@/components/agent/DialogAgentSwitch';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router';
import {
  type AgentKind,
  type ChatFileRef,
  agentModelLabel,
  MR_CHAT_MAX_HISTORY,
  MR_CHAT_MAX_MESSAGE,
  type ExplainThreadResult,
  extractMentions,
  MENTION_MAX,
  type MrChatMessage,
  type ThreadChatTurn,
} from '@relay/shared';
import { describeError } from '@/lib/api';
import { sessionHref, sessionStateLabel, useMrSessions } from '@/lib/mrSessions';
import { agentDefaultModel, useAgentPicker } from '@/lib/agentPicker';
import { repoMentions, uploadChatFilesWithMarks } from '@/lib/chatFilesApi';
import type { AttachFile } from '@/cockpit/attachments';
import { MarkAgainScope } from '@/components/chat/markAgainScope';
import { SentMessage } from '@/components/chat/SentMessage';
import {
  blindTo,
  ImageAgentHint,
  useImageGuard,
  type ImageSendChoice,
} from '@/components/chat/ImageAgentGuard';
import { Composer } from '@/components/composer/Composer';
import {
  useThreadAgent,
  useThreadChat,
  useThreadChatState,
  useThreadExplain,
  type ThreadAgentMode,
} from '@/lib/workflowApi';
import { Badge } from '@/components/Badge';
import { GeneratedBy } from '@/components/GeneratedBy';
import { Stamp } from '@/components/Stamp';
import { Markdown } from '@/components/Markdown';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { MrMentionContext } from '@/components/mention/mrMentionContext';
import { isOpenMr } from '@/components/mention/mrTone';
import { useRepoMrs } from '@/components/mention/useRepoMrs';
import { toMentionBranches } from '@/components/mention/useWsMention';
import { useWsBranches, useWorkspaces } from '@/lib/cockpitApi';
import { useBranches } from '@/lib/reviewApi';
import { Spinner } from '@/components/loading';
import { cn } from '@/lib/utils';
import { VerdictActions } from '@/components/mr/VerdictActions';
import { toastCopied } from '@/components/toast';

const VERDICT_VARIANT: Record<
  ExplainThreadResult['verdict'],
  'success' | 'warning' | 'secondary' | 'outline'
> = {
  valid: 'warning',
  partly: 'warning',
  addressed: 'success',
  mismatch: 'secondary',
  unclear: 'outline',
};

/** English verdict names for the AI and the agent (the prompt language), not for display. */
const VERDICT_PROMPT: Record<ExplainThreadResult['verdict'], string> = {
  valid: 'Reviewer is right',
  partly: 'Partly right',
  addressed: 'Already addressed',
  mismatch: "Doesn't match the changes",
  unclear: 'Not enough evidence',
};

/** The verdict card as plain text, so a follow-up (and the agent) knows what was said first. */
function explanationText(r: ExplainThreadResult): string {
  return [
    `Verdict: ${VERDICT_PROMPT[r.verdict]}.`,
    r.summary,
    r.whatChanged ? `What the MR changed: ${r.whatChanged}` : '',
    `Suggested reply to the reviewer: ${r.suggestedReply}`,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * "Ask AI" on a reviewer's thread (Code Review and MR Detail). One button opens a panel: the AI first checks the
 * comment against the MR's commits and changes (verdict + a reply for the reviewer), then I can ask follow-ups or add
 * context (links are opened) in the same conversation. When it needs code, "Hand to agent" gives the conversation so
 * far to the MR's Cockpit session (a new one when none runs, or when asked): "Review" only reads and advises, "Fix"
 * commits the change. The server re-reads the thread, its code and attachments.
 */
export function ThreadAgentActions({
  repo,
  iid,
  discussionId,
}: {
  repo: string;
  iid: number;
  discussionId: string;
}) {
  const { t: tr } = useTranslation();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  // Branch lists load on the first `@`, not with the panel (the MR's files load in the Composer).
  const [wantFiles, setWantFiles] = useState(false);
  const activateFiles = useCallback(() => setWantFiles(true), []);
  // `@branch:` names come from the repo workspace on this Mac, when one holds the repo.
  const workspaces = useWorkspaces();
  const repoWsId = workspaces.data?.find((w) => w.repoId === repo && w.kind === 'repo')?.id ?? null;
  const branchList = useWsBranches(wantFiles ? repoWsId : null);
  // No repo workspace on this Mac: `@branch:` lists the branches on GitLab instead.
  const gitlabBranches = useBranches(
    wantFiles && workspaces.isSuccess && !repoWsId ? repo : '',
    '',
  );
  const branches = useMemo(
    () =>
      repoWsId
        ? toMentionBranches(branchList.data?.branches)
        : gitlabBranches.data?.branches.map((b) => ({ name: b.name, remoteOnly: true })),
    [repoWsId, branchList.data, gitlabBranches.data],
  );
  const branchesLoading = wantFiles && (repoWsId ? branchList.isLoading : gitlabBranches.isLoading);
  // `!` / `@mr:` suggest the other open MRs of this repo only; a merged or closed one typed by hand is still known.
  const repoMrs = useRepoMrs(repo);
  const mrs = useMemo(
    () => repoMrs.all?.filter((m) => isOpenMr(m) && m.iid !== iid).sort((a, b) => b.iid - a.iid),
    [repoMrs.all, iid],
  );
  const here = `${pathname}${search}`;
  const mrSession = useMrSessions(repo, iid)[0];
  const [fresh, setFresh] = useState(false);
  const start = useThreadAgent();
  const explain = useThreadExplain();
  const chat = useThreadChat();
  const ids = { repoId: repo, iid, discussionId };
  const saved = useThreadChatState(ids);
  const [open, setOpen] = useState(false);
  /** The question on its way: shown after the first `keep` saved turns until the answer is saved. */
  const [pending, setPending] = useState<{
    keep: number;
    text: string;
    at: number;
    files?: ChatFileRef[];
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<unknown>(null);
  const guard = useImageGuard();
  const explanation = explain.isPending ? null : (saved.data?.explanation ?? explain.data ?? null);
  const savedTurns: ThreadChatTurn[] = explain.isPending ? [] : (saved.data?.turns ?? []);
  const turns: ThreadChatTurn[] = pending
    ? [
        ...savedTurns.slice(0, pending.keep),
        {
          role: 'user',
          text: pending.text,
          at: pending.at,
          ...(pending.files?.length ? { files: pending.files } : {}),
        },
      ]
    : savedTurns;
  const busy = explain.isPending || chat.isPending || uploading;
  // "Fix this now" points at the Fix button: the agent and model stay the user's pick, and Fix starts it.
  const fixButton = useRef<HTMLButtonElement>(null);
  const [fixArmed, setFixArmed] = useState(false);
  const armFix = () => {
    setFixArmed(true);
    requestAnimationFrame(() => {
      fixButton.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      fixButton.current?.focus({ preventScroll: true });
    });
  };
  const [agentPick, setAgentPick] = useState<AgentKind | null>(null);
  const [modelPick, setModelPick] = useState<string | null>(null);
  const { agent, model, models, agents, cfg } = useAgentPicker(agentPick, modelPick);
  // Ask AI (first answer, Try again, follow-ups) runs on the agent and model the pickers show, like Review and Fix.
  const picked = { agent, model };

  /** The conversation as the AI and the agent get it: the first explanation, then the first `upTo` turns. */
  const history = (upTo = savedTurns.length): MrChatMessage[] =>
    [
      ...(explanation ? [{ role: 'assistant' as const, text: explanationText(explanation) }] : []),
      ...savedTurns.slice(0, upTo).map((t) => ({
        role: t.role,
        text: t.text,
        ...(t.role === 'user' && t.files?.length ? { files: t.files } : {}),
      })),
    ]
      .slice(-MR_CHAT_MAX_HISTORY)
      .map((m) => ({ ...m, text: m.text.slice(0, MR_CHAT_MAX_MESSAGE) }));

  const runExplain = () => explain.mutate({ ...ids, ...picked });
  // Opening the panel asks the AI only when nothing is saved for this thread yet.
  const asked = useRef(false);
  useEffect(() => {
    if (!open || asked.current || saved.isLoading || explanation || savedTurns.length) return;
    if (explain.isPending || explain.error) return;
    asked.current = true;
    runExplain();
  }, [open, saved.isLoading, explanation, savedTurns.length]);
  const toggle = () => setOpen((o) => !o);

  /**
   * Sends `q` (with its saved `files`) after the first `keep` saved turns; the server drops whatever came after them.
   * `choice`: how images go when the picked agent cannot see them. `done` clears the box once it is answered.
   */
  const send = (
    q: string,
    keep: number,
    files: ChatFileRef[],
    choice: ImageSendChoice,
    done?: () => void,
  ) => {
    if (explain.isPending || chat.isPending) return;
    const mentions = repoMentions(extractMentions(q), files);
    setPending({ keep, text: q, at: Date.now(), files });
    const who =
      choice.agent && choice.agent !== agent
        ? { agent: choice.agent, model: agentDefaultModel(cfg, choice.agent) }
        : picked;
    chat.mutate(
      {
        ...ids,
        ...who,
        question: q,
        history: history(keep),
        keep,
        ...(mentions.length ? { mentions } : {}),
        ...(files.length ? { files } : {}),
        ...(choice.skipImages ? { skipImages: true } : {}),
      },
      {
        onSettled: () => setPending(null),
        onSuccess: () => done?.(),
      },
    );
  };
  /** The box's Send: files are saved in Relay first, then the question goes with their refs. */
  const ask = (body: string, done: () => void, attached: readonly AttachFile[]) => {
    if (busy) return;
    guard.send(agent, attached, (choice) => {
      void (async () => {
        setUploadError(null);
        let q = choice.notes ? `${body}\n\n${choice.notes}` : body;
        let files: ChatFileRef[] = [];
        if (attached.length) {
          setUploading(true);
          try {
            // Marked images add their marked copy, and the marks' legend goes under the text.
            ({ text: q, files } = await uploadChatFilesWithMarks(q, attached));
          } catch (e) {
            setUploadError(e);
            return;
          } finally {
            setUploading(false);
          }
        }
        send(q, savedTurns.length, files, choice, done);
      })();
    });
  };
  /** A new answer to the question before turn `i`; the turns after it are dropped. */
  const regenerate = (i: number) => {
    const q = savedTurns[i - 1];
    if (q?.role === 'user') send(q.text, i - 1, q.files ?? [], { skipImages: blindTo(agent) });
  };
  const go = (mode: ThreadAgentMode) => {
    const conversation = history();
    const mentions = extractMentions(
      savedTurns
        .filter((x) => x.role === 'user')
        .map((x) => x.text)
        .join('\n'),
      MENTION_MAX,
    );
    start.mutate(
      {
        ...ids,
        mode,
        agent,
        model,
        ...(conversation.length ? { conversation } : {}),
        ...(mentions.length ? { mentions } : {}),
        ...(fresh ? { newSession: true } : {}),
      },
      {
        onSuccess: (r) =>
          void navigate(sessionHref({ id: r.sessionId, workspaceId: r.workspaceId }, here)),
      },
    );
  };
  const pendingMode = start.isPending ? start.variables?.mode : null;

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {mrSession?.mr?.discussionId === discussionId && (
          <Link
            to={sessionHref(mrSession, here)}
            className="inline-flex h-8 items-center gap-1.5 rounded-control border px-2.5 text-xs font-medium hover:bg-accent"
            title="The agent session working on this thread"
          >
            <Bot className="size-3.5" aria-hidden />
            Agent · {sessionStateLabel(mrSession)}
          </Link>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-expanded={false}
          title={tr('review.threadChat.buttonTitle')}
          onClick={toggle}
        >
          <Sparkles className="size-3.5" aria-hidden />
          {explanation || turns.length ? tr('review.threadChat.show') : tr('review.threadChat.ask')}
        </Button>
        <AiInfo feature={['explain-thread', 'explain-thread-chat']} className="self-center" />
      </div>
    );
  }

  return (
    <MrMentionContext.Provider value={repoMrs.byIid}>
      <MarkAgainScope>
        <section
          aria-label={tr('review.threadChat.panelLabel')}
          className="grid gap-2 rounded-surface border border-primary/30 bg-primary/5 p-3 text-sm"
        >
          <header className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-medium text-primary-ink">
              <Sparkles className="size-3.5" aria-hidden /> {tr('review.threadChat.ask')}
              <AiInfo feature={['explain-thread', 'explain-thread-chat']} />
            </p>
            <Button type="button" size="sm" variant="ghost" aria-expanded onClick={toggle}>
              <ChevronUp className="size-3.5" aria-hidden /> {tr('review.threadChat.hide')}
            </Button>
          </header>

          {(explain.isPending || (saved.isLoading && !explanation)) && (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Spinner className="size-3.5" aria-hidden />
              {tr('review.threadChat.checking')}
            </p>
          )}
          {explain.error && (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs text-destructive">{describeError(explain.error)}</p>
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={runExplain}>
                <RotateCcw className="size-3.5" aria-hidden /> {tr('review.threadChat.tryAgain')}
              </Button>
            </div>
          )}
          {explanation && (
            <ThreadExplanation r={explanation} busy={busy} onRegenerate={runExplain} />
          )}
          {explanation && (
            <VerdictActions r={explanation} discussionId={discussionId} onFix={armFix} />
          )}

          {turns.map((t, i) =>
            t.role === 'user' ? (
              <div key={i} className="ml-auto grid max-w-[85%] justify-items-end gap-1">
                <SentMessage
                  text={t.text}
                  files={t.files}
                  bubbleClassName="rounded-control bg-background/80 px-2.5 py-1.5"
                />
                <Stamp at={t.at} />
              </div>
            ) : (
              <div key={i} className="grid gap-1">
                <Markdown source={t.text} repo={repo} className="leading-relaxed" />
                <div className="flex flex-wrap items-center gap-2">
                  <GeneratedBy by={t.generatedBy} />
                  <RegenerateButton
                    disabled={busy}
                    title={tr('review.threadChat.regenerateTitle')}
                    onClick={() => regenerate(i)}
                  />
                </div>
              </div>
            ),
          )}
          {chat.isPending && (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Spinner className="size-3.5" aria-hidden /> {tr('review.threadChat.thinking')}
            </p>
          )}
          {chat.error && <p className="text-xs text-destructive">{describeError(chat.error)}</p>}

          <Composer
            repo={repo}
            iid={iid}
            fileInsert="path"
            files="local"
            maxLength={MR_CHAT_MAX_MESSAGE}
            placeholder={tr('review.threadChat.placeholder')}
            submitLabel={tr('review.threadChat.send')}
            pending={busy}
            error={uploadError}
            onSubmit={ask}
            mention={{
              local: true,
              branches,
              branchesLoading,
              mrs,
              mrsLoading: repoMrs.loading,
              mrLookup: repoMrs.byIid,
              onActivate: activateFiles,
            }}
            belowBox={(attached) => <ImageAgentHint agent={agent} files={attached} />}
          />
          {guard.dialog}

          <footer
            className={cn(
              'flex flex-wrap items-center gap-2 border-t border-primary/20 pt-2',
              fixArmed &&
                'rounded-control ring-2 ring-primary/40 ring-offset-2 ring-offset-background',
            )}
          >
            <span className="text-xs text-muted-foreground">Hand to agent</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={start.isPending}
              title="Agent session with this conversation: explains the comment and proposes a fix, without changing files"
              onClick={() => go('review')}
            >
              {pendingMode === 'review' ? (
                <Spinner className="size-3.5" aria-hidden />
              ) : (
                <Bot className="size-3.5" aria-hidden />
              )}
              Review
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={start.isPending}
              ref={fixButton}
              variant={fixArmed ? 'default' : 'outline'}
              title="Agent session with this conversation: plans, then makes the change as a new commit on the MR's branch"
              onClick={() => go('fix')}
            >
              {pendingMode === 'fix' ? (
                <Spinner className="size-3.5" aria-hidden />
              ) : (
                <Wrench className="size-3.5" aria-hidden />
              )}
              Fix
            </Button>
            <DialogAgentSwitch
              surface="threadAgent"
              label="Agent for Ask AI, Review and Fix"
              value={agent}
              kinds={agents}
              onChange={(k) => {
                setAgentPick(k);
                setModelPick(null);
              }}
            />
            <Select
              aria-label="Model for Ask AI, Review and Fix"
              className="h-8 w-auto text-xs"
              value={model}
              disabled={start.isPending}
              title={
                agent === 'claude' && cfg && model === cfg.planModel && cfg.execModel !== model
                  ? `Plans on this model, then switches to ${cfg.execModel} (${cfg.execEffort}) when you approve the plan`
                  : undefined
              }
              onChange={(e) => setModelPick(e.target.value)}
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
              {!models.some((m) => m.id === model) && (
                <option value={model}>{agentModelLabel(model)}</option>
              )}
            </Select>
          </footer>
          {mrSession && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>
                {fresh
                  ? 'Review and Fix start a new session.'
                  : `Review and Fix continue this MR's agent session (${sessionStateLabel(mrSession)}).`}
              </span>
              <Link
                to={sessionHref(mrSession, here)}
                className="font-medium text-primary-ink hover:underline"
              >
                Open session →
              </Link>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  className="size-3.5 accent-primary"
                  checked={fresh}
                  onChange={(e) => setFresh(e.target.checked)}
                />
                New session
              </label>
            </div>
          )}
          {start.error && <p className="text-xs text-destructive">{describeError(start.error)}</p>}
        </section>
      </MarkAgainScope>
    </MrMentionContext.Provider>
  );
}

function RegenerateButton({
  disabled,
  title,
  onClick,
}: {
  disabled: boolean;
  title: string;
  onClick: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="h-6 px-1.5 text-xs text-muted-foreground"
      disabled={disabled}
      title={title}
      onClick={onClick}
    >
      <RotateCcw className="size-3" aria-hidden /> {t('review.threadChat.regenerate')}
    </Button>
  );
}

function ThreadExplanation({
  r,
  busy,
  onRegenerate,
}: {
  r: ExplainThreadResult;
  busy: boolean;
  onRegenerate: () => void;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(r.suggestedReply).then(() => {
      setCopied(true);
      toastCopied();
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2">
        <Badge variant={VERDICT_VARIANT[r.verdict]}>
          {t(`review.threadChat.verdict.${r.verdict}`)}
        </Badge>
      </div>
      <p className="leading-relaxed whitespace-pre-wrap">{r.summary}</p>
      {r.whatChanged && (
        <div className="grid gap-0.5">
          <p className="text-xs font-medium text-muted-foreground">
            {t('review.threadChat.whatChanged')}
          </p>
          <p className="leading-relaxed whitespace-pre-wrap text-muted-foreground">
            {r.whatChanged}
          </p>
        </div>
      )}
      <div className="grid gap-1">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-muted-foreground">
            {t('review.threadChat.suggestedReply')}
          </p>
          <Button type="button" size="sm" variant="ghost" onClick={copy}>
            {copied ? (
              <Check className="size-3.5" aria-hidden />
            ) : (
              <Copy className="size-3.5" aria-hidden />
            )}
            {copied ? t('review.threadChat.copied') : t('review.threadChat.copy')}
          </Button>
        </div>
        <p className="rounded-control bg-background/60 p-2 leading-relaxed whitespace-pre-wrap">
          {r.suggestedReply}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <GeneratedBy by={r.generatedBy} />
        <RegenerateButton
          disabled={busy}
          title={t('review.threadChat.regenerateExplainTitle')}
          onClick={onRegenerate}
        />
      </div>
    </div>
  );
}
