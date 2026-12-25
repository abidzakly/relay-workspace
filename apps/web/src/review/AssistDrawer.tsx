import * as DialogPrimitive from '@radix-ui/react-dialog';
import { AiInfo } from '@/components/AiInfo';
import { SurfaceAgentSwitch } from '@/components/agent/SurfaceAgentSwitch';
import type { AgentSurface } from '@/lib/agentPin';
import { Check, CornerDownRight, RotateCcw, Sparkles, Wand2 } from 'lucide-react';
import { Fragment, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MR_CHAT_MAX_HISTORY,
  MR_CHAT_MAX_MESSAGE,
  extractMentions,
  type AgentKind,
  type AiGeneratedBy,
  type ChatFileRef,
  type ExplainChangeOutput,
  type MrChatMessage,
  type ReviewAssistSource,
} from '@relay/shared';
import { GeneratedBy } from '@/components/GeneratedBy';
import { Stamp } from '@/components/Stamp';
import { Button } from '@/components/ui/button';
import { Composer } from '@/components/composer/Composer';
import { MarkAgainScope } from '@/components/chat/markAgainScope';
import { SentMessage } from '@/components/chat/SentMessage';
import { blindTo, ImageAgentHint, useImageGuard } from '@/components/chat/ImageAgentGuard';
import type { AttachFile } from '@/cockpit/attachments';
import { useAgentPin } from '@/lib/agentPin';
import { uploadChatFilesWithMarks } from '@/lib/chatFilesApi';
import { describeError } from '@/lib/api';
import { useBranchSummary, useMrChat } from '@/lib/mrCreateApi';
import { useExplainChat } from '@/lib/reviewAssistApi';
import { cn } from '@/lib/utils';
import { useNarrow } from '@/workspace/useMedia';
import { LoadStage, type LoadStep } from '@/components/loading';
import {
  baseName,
  FileLinksContext,
  PaneHeader,
  useFileLinks,
  type ChatContext,
} from './assistShared';
import { ProposePane } from './ProposePane';

export type { ChatContext } from './assistShared';

/** What the drawer shows: a file's Explain chat, or Propose changes for a file (`file`) or the whole branch (null). */
export type AssistTarget =
  | { kind: 'explain'; file: string }
  | { kind: 'explain-branch' }
  | { kind: 'propose'; files: string[]; chat?: ChatContext };

/** The branch "Explain branch" summarises: Create MR's view (`base` = what it is compared with). */
export interface AssistBranch {
  repo: string;
  branch: string;
  base?: string;
}

type Turn =
  | { role: 'user'; text: string; mentions?: string[]; at?: number; files?: ChatFileRef[] }
  | ({ role: 'assistant'; generatedBy: AiGeneratedBy } & ExplainChangeOutput);

/**
 * The Code Review assist drawer. On a wide screen it sits beside the diff without dimming it, so the reviewer can
 * read the code while reading the explanation; on a phone it covers the screen. Stays mounted while the review is
 * open, so each file's Explain conversation survives closing and reopening it.
 */
export function AssistDrawer({
  source,
  branch,
  target,
  files,
  onJumpToFile,
  onTarget,
  onClose,
}: {
  source: ReviewAssistSource;
  /** For "Explain branch"; null hides it. */
  branch: AssistBranch | null;
  target: AssistTarget | null;
  /** Paths of the changed files. */
  files: readonly string[];
  onJumpToFile: (path: string) => void;
  /** Switches the drawer to another view (Explain → Propose and back). */
  onTarget: (t: AssistTarget) => void;
  onClose: () => void;
}) {
  const narrow = useNarrow();
  const [chats, setChats] = useState<ReadonlyMap<string, Turn[]>>(() => new Map());
  const [branchTurns, setBranchTurns] = useState<BranchTurn[]>([]);
  const last = useRef<AssistTarget | null>(null);
  if (target) last.current = target;
  const shown = target ?? last.current;

  const links = useFileLinks(files, (path) => {
    if (narrow) onClose();
    onJumpToFile(path);
  });

  return (
    <DialogPrimitive.Root
      open={target !== null}
      onOpenChange={(o) => !o && onClose()}
      modal={narrow}
    >
      <DialogPrimitive.Portal>
        {narrow && (
          <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-scrim/45 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        )}
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // Beside the diff: clicking or scrolling the code must not close it.
          onInteractOutside={(e) => !narrow && e.preventDefault()}
          // Escape with the @ file list open closes the list (in the composer), not the drawer.
          onEscapeKeyDown={(e) => {
            const el = document.activeElement;
            const listOpen =
              el?.getAttribute('role') === 'combobox' &&
              el.getAttribute('aria-expanded') === 'true';
            if (listOpen || el?.hasAttribute('data-esc-local')) e.preventDefault();
          }}
          className={cn(
            'fixed inset-y-0 right-0 z-[60] flex w-full flex-col bg-popover outline-none sm:w-[min(36rem,46vw)]',
            'border-l border-hairline shadow-[-12px_0_32px_-16px_rgb(0_0_0/0.18)]',
            'data-[state=open]:animate-in data-[state=open]:slide-in-from-right data-[state=open]:duration-300 data-[state=open]:ease-out',
            'data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=closed]:duration-200',
          )}
        >
          <FileLinksContext.Provider value={links}>
            <MarkAgainScope>
              {shown?.kind === 'explain' && (
                <ExplainPane
                  key={shown.file}
                  source={source}
                  file={shown.file}
                  turns={chats.get(shown.file) ?? []}
                  setTurns={(fn) =>
                    setChats((prev) =>
                      new Map(prev).set(shown.file, fn(prev.get(shown.file) ?? [])),
                    )
                  }
                  onMakeChange={onTarget}
                />
              )}
              {shown?.kind === 'explain-branch' && branch && (
                <BranchExplainPane
                  branch={branch}
                  turns={branchTurns}
                  setTurns={setBranchTurns}
                  onMakeChange={onTarget}
                />
              )}
              {shown?.kind === 'propose' && (
                <ProposePane
                  key={`${shown.files.join('\n')}|${shown.chat ? JSON.stringify(shown.chat.from) : ''}`}
                  source={source}
                  initialFiles={shown.files}
                  chat={shown.chat}
                  onBackToChat={(from) =>
                    onTarget(
                      from.kind === 'file'
                        ? { kind: 'explain', file: from.file }
                        : { kind: 'explain-branch' },
                    )
                  }
                />
              )}
            </MarkAgainScope>
          </FileLinksContext.Provider>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

// ───────────────────────────── inline text ─────────────────────────────

/** `code` and **bold** in an AI sentence, as React nodes (never HTML). A changed file's name becomes a jump. */
function Inline({ text }: { text: string }) {
  const links = useContext(FileLinksContext);
  const parts = text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g);
  return (
    <>
      {parts.map((part, i) => {
        if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
          return (
            <strong key={i} className="font-semibold text-foreground">
              {part.slice(2, -2)}
            </strong>
          );
        }
        if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
          const code = part.slice(1, -1);
          const path = links?.find(code);
          if (path) {
            return (
              <button
                key={i}
                type="button"
                onClick={() => links!.jump(path)}
                title={`Show ${path} in the diff`}
                className="ax-code ax-code-link"
              >
                {code}
              </button>
            );
          }
          return (
            <code key={i} className="ax-code">
              {code}
            </code>
          );
        }
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}

/** A follow-up answer: paragraphs, and `- ` lines as a list. */
function Prose({ text }: { text: string }) {
  const blocks = text.trim().split(/\n{2,}/);
  return (
    <div className="grid gap-2.5">
      {blocks.map((b, i) => {
        const lines = b.split('\n');
        if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
          return (
            <ul key={i} className="ax-list">
              {lines.map((l, j) => (
                <li key={j}>
                  <Inline text={l.replace(/^\s*[-*]\s+/, '')} />
                </li>
              ))}
            </ul>
          );
        }
        return (
          <p key={i} className="whitespace-pre-wrap">
            <Inline text={b} />
          </p>
        );
      })}
    </div>
  );
}

// ───────────────────────────── explain ─────────────────────────────

function Section({ label, points }: { label: string; points: readonly string[] }) {
  if (points.length === 0) return null;
  return (
    <section className="grid gap-1.5">
      <h3 className="ax-label">{label}</h3>
      <ul className="ax-list">
        {points.map((p, i) => (
          <li key={i}>
            <Inline text={p} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "Before you approve": the reviewer ticks what they checked (kept with the conversation's turn). */
function Checklist({
  points,
  label = 'Before you approve',
}: {
  points: readonly string[];
  label?: string;
}) {
  const [done, setDone] = useState<ReadonlySet<number>>(new Set());
  if (points.length === 0) return null;
  return (
    <section className="grid gap-1.5">
      <h3 className="ax-label flex items-center justify-between">
        {label}
        <span className="tabular-nums normal-case">
          {done.size}/{points.length}
        </span>
      </h3>
      <ul className="grid gap-0.5">
        {points.map((p, i) => {
          const on = done.has(i);
          return (
            <li key={i}>
              <label className={cn('ax-check', on && 'ax-check-on')}>
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={on}
                  onChange={() =>
                    setDone((prev) => {
                      const next = new Set(prev);
                      if (next.has(i)) next.delete(i);
                      else next.add(i);
                      return next;
                    })
                  }
                />
                <span className="ax-box" aria-hidden>
                  <Check className="size-3" strokeWidth={3} />
                </span>
                <span className="min-w-0">
                  <Inline text={p} />
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Brief({ t }: { t: Extract<Turn, { role: 'assistant' }> }) {
  return (
    <article className="grid gap-5">
      {t.tldr && (
        <p className="text-[0.9375rem] leading-relaxed font-medium text-foreground text-pretty">
          <Inline text={t.tldr} />
        </p>
      )}
      <Section label="What changed" points={t.changed} />
      <Section label="Why" points={t.why} />
      <Section label="Side effects" points={t.effects} />
      <Checklist points={t.checks} />
      <GeneratedBy by={t.generatedBy} />
    </article>
  );
}

/** What the AI said, as plain text for the conversation history it gets back. */
function turnText(t: Turn): string {
  if (t.role === 'user') {
    return t.mentions?.length
      ? `${t.text}\n(mentioned: ${t.mentions.map(baseName).join(', ')})`
      : t.text;
  }
  if (t.answer.trim()) return t.answer;
  const list = (title: string, xs: readonly string[]) =>
    xs.length ? [`${title}:`, ...xs.map((x) => `- ${x}`)] : [];
  return [
    t.tldr,
    ...list('Changed', t.changed),
    ...list('Why', t.why),
    ...list('Side effects', t.effects),
    ...list('Check', t.checks),
  ].join('\n');
}

function Thinking({ first }: { first: boolean }) {
  const { t } = useTranslation();
  const steps: LoadStep[] = first
    ? [
        { at: 0, text: t('shell.loaders.assistRead') },
        { at: 5, text: t('shell.loaders.assistThink') },
        { at: 15, text: t('shell.loadingSlow') },
      ]
    : [
        { at: 0, text: t('shell.loaders.assistThink') },
        { at: 10, text: t('shell.loadingSlow') },
      ];
  return (
    <div className="grid gap-3" role="status">
      <LoadStage steps={steps} className="text-xs" />
      {first && (
        <div className="grid gap-2" aria-hidden>
          <span className="ax-skel w-11/12" />
          <span className="ax-skel w-3/4" />
          <span className="ax-skel mt-3 w-1/4" />
          <span className="ax-skel w-5/6" />
          <span className="ax-skel w-2/3" />
        </div>
      )}
    </div>
  );
}

function UserBubble({
  text,
  mentions,
  at,
  files,
}: {
  text: string;
  mentions: readonly string[];
  at?: number | undefined;
  files?: readonly ChatFileRef[] | undefined;
}) {
  const links = useContext(FileLinksContext);
  return (
    <div className="grid max-w-[85%] justify-items-end gap-1 justify-self-end">
      <SentMessage
        text={text}
        files={files}
        bubbleClassName="rounded-2xl rounded-br-md bg-muted px-3.5 py-2 text-foreground"
      />
      {mentions.length > 0 && (
        <div className="flex flex-wrap justify-end gap-1">
          {mentions.map((m) => (
            <button
              key={m}
              type="button"
              className="ax-code ax-code-link text-[0.6875rem]"
              title={`Show ${m} in the diff`}
              onClick={() => links?.jump(m)}
            >
              @{baseName(m)}
            </button>
          ))}
        </div>
      )}
      <Stamp at={at} />
    </div>
  );
}

/** What a sent question carries besides its text. */
interface AskExtras {
  /** Changed files `@`-mentioned in it (their diffs go to the AI). */
  mentions: string[];
  /** Files sent with it, saved in Relay (`POST /api/chat-files`). */
  files: ChatFileRef[];
  /** Images go by name only (the picked agent cannot see them). */
  skipImages: boolean;
  /** This one answer from another agent ("Answer with Claude"). */
  agent?: AgentKind;
}

/**
 * The follow-up box shared by the Explain panes: suggestion chips, then the full Composer (Write / Preview, `@` to
 * mention another changed file, pasted or dropped images and text files that stay in Relay). `done` clears the box
 * once the question is answered; on a failed send the text stays.
 */
function ChatBox({
  repo,
  pending,
  suggestions,
  onAsk,
  mentionFiles,
  placeholder,
  actions,
  surface,
}: {
  /** Whose agent pick this box uses (`agentPin.ts`). */
  surface: AgentSurface;
  /** The repo the chat is about (Preview links, `!` MRs). */
  repo: string;
  pending: boolean;
  suggestions: readonly string[];
  onAsk: (question: string, extras: AskExtras, done: () => void) => void;
  /** Files that can be @-mentioned; absent = no mentions (the whole branch is already in view). */
  mentionFiles?: readonly string[];
  placeholder: string;
  /** Extra actions under the box (e.g. "Change this…"). */
  actions?: ReactNode;
}) {
  const { t } = useTranslation();
  const [pick] = useAgentPin(surface);
  const guard = useImageGuard();
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<unknown>(null);
  const changed = useMemo(
    () =>
      (mentionFiles ?? []).map((path) => ({
        path,
        added: 0,
        removed: 0,
        status: 'modified' as const,
      })),
    [mentionFiles],
  );
  const busy = pending || uploading;

  const submit = (body: string, done: () => void, attached: readonly AttachFile[]) => {
    if (busy) return;
    guard.send(pick?.kind, attached, (choice) => {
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
        const mentions = mentionFiles
          ? extractMentions(q)
              .filter((m) => mentionFiles.includes(m))
              .slice(0, 8)
          : [];
        onAsk(
          q,
          {
            mentions,
            files,
            skipImages: choice.skipImages,
            ...(choice.agent ? { agent: choice.agent } : {}),
          },
          done,
        );
      })();
    });
  };
  const shown = busy ? [] : suggestions.slice(0, 3);

  return (
    <footer className="grid gap-2 border-t border-hairline px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">
      {shown.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Suggested questions">
          {shown.map((q) => (
            <button
              key={q}
              type="button"
              className="ax-suggest"
              onClick={() =>
                onAsk(q, { mentions: [], files: [], skipImages: blindTo(pick?.kind) }, () => {})
              }
            >
              <CornerDownRight className="size-3 shrink-0 opacity-60" aria-hidden />
              {q}
            </button>
          ))}
        </div>
      )}
      <SurfaceAgentSwitch surface={surface} side="top" className="justify-self-start" />
      <Composer
        repo={repo}
        fileInsert="path"
        files="local"
        maxLength={MR_CHAT_MAX_MESSAGE}
        placeholder={placeholder}
        submitLabel={t('chatInput.send')}
        pending={busy}
        error={uploadError}
        onSubmit={submit}
        mention={{ changed, changeStats: false }}
        belowBox={(attached) => <ImageAgentHint agent={pick?.kind} files={attached} />}
      />
      {guard.dialog}
      {actions}
    </footer>
  );
}

/** Under an Explain chat: turn what was learned into a change (Propose, with this chat attached). */
function MakeChangeAction({ onClick, hint }: { onClick: () => void; hint: string }) {
  return (
    <div className="flex items-center justify-between gap-3 pt-0.5">
      <span className="min-w-0 truncate text-2xs text-muted-foreground">{hint}</span>
      <Button size="sm" variant="outline" className="shrink-0" onClick={onClick}>
        <Wand2 className="size-3.5" aria-hidden /> Change this…
      </Button>
    </div>
  );
}

/** The scrolling conversation area; follows new turns to the bottom. */
function ChatScroll({
  count,
  pending,
  children,
}: {
  count: number;
  pending: boolean;
  children: ReactNode;
}) {
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (count > 1 || pending) endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [count, pending]);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 sm:px-5">
      <div className="grid gap-6 text-sm leading-relaxed text-foreground/85" aria-live="polite">
        {children}
      </div>
      <div ref={endRef} />
    </div>
  );
}

function FailedFirst({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-destructive">
      {describeError(error)}
      {onRetry && (
        <Button size="sm" variant="outline" onClick={onRetry}>
          <RotateCcw className="size-3.5" aria-hidden /> Try again
        </Button>
      )}
    </div>
  );
}

const historyOf = (
  turns: readonly { role: 'user' | 'assistant'; files?: ChatFileRef[] }[],
  text: (i: number) => string,
): MrChatMessage[] =>
  turns
    .slice(-MR_CHAT_MAX_HISTORY)
    .map((t, i, all) => ({
      role: t.role,
      text: text(turns.length - all.length + i).slice(0, MR_CHAT_MAX_MESSAGE),
      ...(t.role === 'user' && t.files?.length ? { files: t.files } : {}),
    }))
    .filter((m) => m.text.trim());

function ExplainPane({
  source,
  file,
  turns,
  setTurns,
  onMakeChange,
}: {
  source: ReviewAssistSource;
  file: string;
  turns: Turn[];
  setTurns: (fn: (prev: Turn[]) => Turn[]) => void;
  onMakeChange: (t: AssistTarget) => void;
}) {
  const chat = useExplainChat();
  const links = useContext(FileLinksContext);

  const ask = (question?: string, extras?: AskExtras, done?: () => void) => {
    if (chat.isPending) return;
    const askedAt = Date.now();
    const mentions = extras?.mentions ?? [];
    const files = extras?.files ?? [];
    chat.mutate(
      {
        source,
        file,
        mentions,
        history: historyOf(turns, (i) => turnText(turns[i]!)),
        ...(question ? { question } : {}),
        ...(files.length ? { files } : {}),
        ...(extras?.skipImages ? { skipImages: true } : {}),
        ...(extras?.agent ? { agent: extras.agent } : {}),
      },
      {
        onSuccess: ({ generatedBy, ...out }) => {
          setTurns((prev) => [
            ...prev,
            ...(question
              ? [
                  {
                    role: 'user' as const,
                    text: question,
                    at: askedAt,
                    ...(mentions.length ? { mentions } : {}),
                    ...(files.length ? { files } : {}),
                  },
                ]
              : []),
            { role: 'assistant', generatedBy, ...out },
          ]);
          done?.();
        },
      },
    );
  };

  // The first explanation runs on open; a reopened file keeps its conversation.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || turns.length > 0) return;
    started.current = true;
    ask();
  }, []);

  const asked = chat.isPending ? chat.variables.question : undefined;
  const askedMentions = chat.isPending ? chat.variables.mentions : [];
  const askedFiles = chat.isPending ? chat.variables.files : undefined;
  const lastAi = [...turns].reverse().find((t) => t.role === 'assistant');

  return (
    <>
      <PaneHeader
        icon={<Sparkles className="size-3.5" aria-hidden />}
        title={
          <>
            Why <span className="font-mono text-[0.8125rem]">{baseName(file)}</span> changed
          </>
        }
        file={file}
        info={<AiInfo feature="explain-change-chat" />}
      />
      <ChatScroll count={turns.length} pending={chat.isPending}>
        {turns.map((t, i) =>
          t.role === 'user' ? (
            <UserBubble
              key={i}
              text={t.text}
              mentions={t.mentions ?? []}
              at={t.at}
              files={t.files}
            />
          ) : t.answer.trim() ? (
            <div key={i} className="grid gap-2">
              <Prose text={t.answer} />
              <GeneratedBy by={t.generatedBy} />
            </div>
          ) : (
            <Brief key={i} t={t} />
          ),
        )}
        {asked && <UserBubble text={asked} mentions={askedMentions} files={askedFiles} />}
        {chat.isPending && <Thinking first={turns.length === 0} />}
        {chat.error && (
          <FailedFirst error={chat.error} onRetry={turns.length === 0 ? () => ask() : undefined} />
        )}
      </ChatScroll>
      <ChatBox
        surface="reviewAssist"
        repo={source.repoId}
        pending={chat.isPending}
        suggestions={lastAi?.role === 'assistant' ? lastAi.followUps : []}
        onAsk={(q, extras, done) => ask(q, extras, done)}
        mentionFiles={(links?.files ?? []).filter((f) => f !== file)}
        placeholder="Ask about this change… type @ to bring in another file"
        actions={
          lastAi && (
            <MakeChangeAction
              hint="Learned something? Turn it into a change."
              onClick={() => {
                const mentioned = turns.flatMap((t) =>
                  t.role === 'user' ? (t.mentions ?? []) : [],
                );
                onMakeChange({
                  kind: 'propose',
                  files: [...new Set([file, ...mentioned])],
                  chat: {
                    from: { kind: 'file', file },
                    conversation: historyOf(turns, (i) => turnText(turns[i]!)),
                  },
                });
              }}
            />
          )
        }
      />
    </>
  );
}

/** A turn of the whole-branch chat (Create MR's `mr-chat`). */
export type BranchTurn =
  | { role: 'user'; text: string; at?: number; files?: ChatFileRef[] }
  | { role: 'assistant'; text: string; generatedBy: AiGeneratedBy };

/**
 * "Explain branch": Create MR's AI summary of the branch, then a chat about it. Same templates, model choice and AI
 * cache as Create MR, so a branch summarised there opens here at once (and the other way round).
 */
function BranchExplainPane({
  branch,
  turns,
  setTurns,
  onMakeChange,
}: {
  branch: AssistBranch;
  turns: BranchTurn[];
  setTurns: (fn: (prev: BranchTurn[]) => BranchTurn[]) => void;
  onMakeChange: (t: AssistTarget) => void;
}) {
  const summary = useBranchSummary(branch.repo, branch.branch, branch.base);
  const chat = useMrChat();
  const s = summary.data;

  const ask = (question: string, extras: AskExtras, done: () => void) => {
    if (!s || chat.isPending) return;
    const askedAt = Date.now();
    const files = extras.files;
    chat.mutate(
      {
        repo: branch.repo,
        branch: branch.branch,
        ...(branch.base ? { base: branch.base } : {}),
        summary: { summary: s.summary, bullets: s.bullets, risks: s.risks },
        history: historyOf(turns, (i) => turns[i]!.text),
        question,
        ...(files.length ? { files } : {}),
        ...(extras.skipImages ? { skipImages: true } : {}),
        ...(extras.agent ? { agent: extras.agent } : {}),
      },
      {
        onSuccess: ({ answer, generatedBy }) => {
          setTurns((prev) => [
            ...prev,
            { role: 'user', text: question, at: askedAt, ...(files.length ? { files } : {}) },
            { role: 'assistant', text: answer, generatedBy },
          ]);
          done();
        },
      },
    );
  };
  const asked = chat.isPending ? chat.variables.question : undefined;
  const askedFiles = chat.isPending ? chat.variables.files : undefined;

  return (
    <>
      <PaneHeader
        icon={<Sparkles className="size-3.5" aria-hidden />}
        title={
          <>
            What <span className="font-mono text-[0.8125rem]">{branch.branch}</span> does
          </>
        }
        file={null}
        info={<AiInfo feature="explain-change-chat" />}
      />
      <ChatScroll count={turns.length} pending={chat.isPending}>
        {summary.isPending && <Thinking first />}
        {summary.error && (
          <FailedFirst error={summary.error} onRetry={() => void summary.refetch()} />
        )}
        {s && (
          <article className="grid gap-5">
            <p className="text-[0.9375rem] leading-relaxed font-medium text-pretty text-foreground">
              <Inline text={s.summary} />
            </p>
            <Section label="Main changes" points={s.bullets} />
            <Checklist label="Before you merge" points={s.risks} />
            <GeneratedBy by={s.generatedBy} />
          </article>
        )}
        {turns.map((t, i) =>
          t.role === 'user' ? (
            <UserBubble key={i} text={t.text} mentions={[]} at={t.at} files={t.files} />
          ) : (
            <div key={i} className="grid gap-2">
              <Prose text={t.text} />
              <GeneratedBy by={t.generatedBy} />
            </div>
          ),
        )}
        {asked && <UserBubble text={asked} mentions={[]} files={askedFiles} />}
        {chat.isPending && <Thinking first={false} />}
        {chat.error && <FailedFirst error={chat.error} />}
      </ChatScroll>
      <ChatBox
        surface="mrCreate"
        repo={branch.repo}
        pending={chat.isPending || !s}
        suggestions={[]}
        onAsk={ask}
        placeholder="Ask about this branch…"
        actions={
          s && (
            <MakeChangeAction
              hint="Rework the branch based on this?"
              onClick={() => {
                const brief = [
                  s.summary,
                  ...s.bullets.map((b) => `- ${b}`),
                  ...(s.risks.length ? ['Risks:', ...s.risks.map((r) => `- ${r}`)] : []),
                ].join('\n');
                onMakeChange({
                  kind: 'propose',
                  files: [],
                  chat: {
                    from: { kind: 'branch' },
                    conversation: [
                      { role: 'assistant' as const, text: brief.slice(0, MR_CHAT_MAX_MESSAGE) },
                      ...historyOf(turns, (i) => turns[i]!.text),
                    ].slice(-MR_CHAT_MAX_HISTORY),
                  },
                });
              }}
            />
          )
        }
      />
    </>
  );
}
