import {
  ArrowLeft,
  AtSign,
  Check,
  Copy,
  MessagesSquare,
  Plus,
  SendHorizontal,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';
import type { ReviewAssistSource, ReviewProposeResult } from '@relay/shared';
import { AiInfo } from '@/components/AiInfo';
import { SurfaceAgentSwitch } from '@/components/agent/SurfaceAgentSwitch';
import { ImageStrip } from '@/components/attach/ImageStrip';
import { useImageAttach } from '@/components/attach/useImageAttach';
import { attachedTokens, toAttachments } from '@/cockpit/attachments';
import { chatFileAsFile } from '@/lib/chatFilesApi';
import { DropOverlay } from '@/components/dropzone/DropOverlay';
import { GeneratedBy } from '@/components/GeneratedBy';
import { MentionField, type MentionFieldHandle } from '@/components/mention/MentionField';
import { useWsMention } from '@/components/mention/useWsMention';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Spinner } from '@/components/loading';
import { describeError } from '@/lib/api';
import { useWorkspaces } from '@/lib/cockpitApi';
import { sessionHref, sessionStateLabel, useMrSessions } from '@/lib/mrSessions';
import { useProposeChange } from '@/lib/reviewAssistApi';
import { cn } from '@/lib/utils';
import { baseName, FileLinksContext, PaneHeader, type ChatContext } from './assistShared';
import { toastCopied } from '@/components/toast';

/** "+ Add file": a filterable list of the changed files not picked yet. */
function AddFile({ files, onAdd }: { files: readonly string[]; onAdd: (path: string) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const listId = useId();
  const shown = files.filter((f) => f.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8);
  if (files.length === 0) return null;
  return (
    <div className="relative">
      <button
        type="button"
        className="ax-suggest"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <Plus className="size-3" aria-hidden /> {t('review.propose.addFile')}
      </button>
      {open && (
        <div className="ax-mention-list top-[calc(100%+0.4rem)] bottom-auto w-[min(22rem,80vw)]">
          <input
            autoFocus
            data-esc-local
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setOpen(false);
              }
              if (e.key === 'Enter' && shown[0]) {
                e.preventDefault();
                onAdd(shown[0]);
                setQ('');
              }
            }}
            placeholder={t('review.propose.filterFiles')}
            aria-label={t('review.propose.filterFiles')}
            className="mb-1 h-8 rounded-md border border-border bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <ul
            id={listId}
            role="listbox"
            aria-label={t('review.propose.changedFiles')}
            className="grid gap-px"
          >
            {shown.map((f) => (
              <li
                key={f}
                role="option"
                aria-selected={false}
                className="ax-mention-opt hover:bg-muted"
                onClick={() => {
                  onAdd(f);
                  setQ('');
                }}
              >
                <span className="truncate font-mono text-xs text-foreground">{baseName(f)}</span>
                <span className="truncate text-2xs text-muted-foreground">{f}</span>
              </li>
            ))}
            {shown.length === 0 && (
              <li className="px-2 py-1.5 text-xs text-muted-foreground">
                {t('review.propose.noMatch')}
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * Propose changes, in the Code Review drawer and on MR Detail: these files or the whole branch, what should change
 * (with `@` mentions and any attached file), then an AI-written agent prompt to edit and send to the branch's agent
 * session. The agent commits and stops (the server adds that rule); the user pushes from the Cockpit. On an MR, the
 * MR's own session is continued unless "New session" is on.
 */
export function ProposePane({
  source,
  initialFiles,
  chat,
  onBackToChat,
}: {
  source: ReviewAssistSource;
  initialFiles: readonly string[];
  /** The Explain discussion this change starts from, if any. */
  chat: ChatContext | undefined;
  onBackToChat?: (from: ChatContext['from']) => void;
}) {
  const { t } = useTranslation();
  const { pathname, search } = useLocation();
  const links = useContext(FileLinksContext);
  const propose = useProposeChange();
  const workspaces = useWorkspaces();
  const wsId =
    workspaces.data?.find((w) => w.repoId === source.repoId && w.kind === 'repo')?.id ?? null;
  const mrSession = useMrSessions(source.repoId, source.kind === 'mr' ? source.iid : 0).find(
    (s) => s.state !== 'exited',
  );
  const changed = useMemo(
    () =>
      (links?.files ?? []).map((path) => ({
        path,
        added: 0,
        removed: 0,
        status: 'modified' as const,
      })),
    [links?.files],
  );
  const mention = useWsMention(wsId, { changed });
  const requestField = useRef<MentionFieldHandle>(null);
  // Any file (Markdown, PDF, logs, images): it only goes to the agent, by path.
  const attach = useImageAttach({ anyFile: true });
  // Files sent in the Explain chat come along (removable): fetched back from Relay once.
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || !chat) return;
    prefilled.current = true;
    const refs = chat.conversation.flatMap((m) => (m.role === 'user' ? (m.files ?? []) : []));
    if (!refs.length) return;
    void Promise.all(refs.map(chatFileAsFile)).then((list) => {
      const ok = list.filter((f): f is File => f !== null);
      if (ok.length) attach.add(ok);
    });
  }, [chat]);
  const [encoding, setEncoding] = useState(false);
  const [scope, setScope] = useState<'files' | 'branch'>(initialFiles.length ? 'files' : 'branch');
  const [files, setFiles] = useState<string[]>(() => [...initialFiles]);
  const [useChat, setUseChat] = useState(Boolean(chat));
  const [fresh, setFresh] = useState(false);
  const [request, setRequest] = useState('');
  const [prompt, setPrompt] = useState('');
  const [result, setResult] = useState<ReviewProposeResult | null>(null);
  const [copied, setCopied] = useState(false);
  const pending = propose.isPending || encoding;
  const sending = encoding || (propose.isPending && propose.variables.send);
  const conversation = useChat && chat ? chat.conversation : [];
  const canWrite =
    (request.trim().length > 0 || conversation.length > 0) &&
    (scope === 'branch' || files.length > 0);

  const base = () => ({
    source,
    scope,
    files: scope === 'files' ? files : [],
    request: request.trim(),
    conversation,
  });

  const write = () => {
    if (!canWrite || pending) return;
    propose.mutate(
      { ...base(), send: false },
      {
        onSuccess: (r) => {
          setPrompt(r.prompt);
          setResult(r);
        },
      },
    );
  };
  const send = async () => {
    if (!prompt.trim() || pending) return;
    setEncoding(true);
    let attachments;
    try {
      attachments = attach.files.length ? await toAttachments(attach.files) : undefined;
    } catch (e) {
      attach.setError((e as Error).message);
      return;
    } finally {
      setEncoding(false);
    }
    propose.mutate(
      {
        ...base(),
        prompt: prompt.trim(),
        send: true,
        ...(attachments ? { attachments } : {}),
        ...(mrSession && fresh ? { newSession: true } : {}),
      },
      {
        onSuccess: (r) => {
          setResult(r);
          if (r.sent) attach.clear();
        },
      },
    );
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      toastCopied();
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard refused: the text stays selectable */
    }
  };

  const fromLabel =
    chat?.from.kind === 'file'
      ? t('review.propose.fileChat', { file: baseName(chat.from.file) })
      : t('review.propose.branchChat');
  const answers = chat ? chat.conversation.filter((m) => m.role === 'assistant').length : 0;

  return (
    <>
      <PaneHeader
        icon={<Wand2 className="size-3.5" aria-hidden />}
        title={t('review.propose.title')}
        file={scope === 'files' && files.length === 1 ? files[0]! : null}
      />
      <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-4 py-5 text-sm sm:px-5">
        {chat && (
          <div className={cn('ax-from', !useChat && 'ax-from-off')}>
            <MessagesSquare className="size-4 shrink-0 opacity-70" aria-hidden />
            <div className="grid min-w-0 flex-1">
              <span className="truncate text-xs font-medium text-foreground">
                {useChat
                  ? t('review.propose.usingChat', { from: fromLabel })
                  : t('review.propose.notUsingChat', { from: fromLabel })}
              </span>
              <span className="text-2xs text-muted-foreground">
                {t('review.propose.chatMessages', { count: chat.conversation.length })} ·{' '}
                {t('review.propose.chatAnswers', { count: answers })}
              </span>
            </div>
            {onBackToChat && (
              <button type="button" className="ax-link" onClick={() => onBackToChat(chat.from)}>
                <ArrowLeft className="size-3" aria-hidden /> {t('review.propose.backToChat')}
              </button>
            )}
            <button
              type="button"
              className="ax-link"
              aria-pressed={useChat}
              onClick={() => setUseChat((u) => !u)}
            >
              {useChat ? t('review.propose.detach') : t('review.propose.attach')}
            </button>
          </div>
        )}

        <section className="grid gap-2">
          <div
            className="flex flex-wrap gap-1"
            role="radiogroup"
            aria-label={t('review.propose.scope')}
          >
            {(
              [
                {
                  id: 'files',
                  label:
                    files.length > 1
                      ? t('review.propose.theseNFiles', { count: files.length })
                      : t('review.propose.theseFiles'),
                },
                { id: 'branch', label: t('review.propose.wholeBranch') },
              ] as const
            ).map((c) => (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={scope === c.id}
                onClick={() => setScope(c.id)}
                className={cn(
                  'rounded-control border px-2 py-1 text-xs',
                  scope === c.id
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'text-muted-foreground',
                )}
              >
                {c.label}
              </button>
            ))}
          </div>
          {scope === 'files' ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {files.map((f) => (
                <span key={f} className="ax-mention" title={f}>
                  <button
                    type="button"
                    className="truncate hover:underline"
                    onClick={() => links?.jump(f)}
                    title={t('review.assist.showInDiff', { file: f })}
                  >
                    {baseName(f)}
                  </button>
                  <button
                    type="button"
                    className="ax-mention-x"
                    aria-label={t('review.propose.removeFile', { file: f })}
                    onClick={() => setFiles((prev) => prev.filter((x) => x !== f))}
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                </span>
              ))}
              <AddFile
                files={(links?.files ?? []).filter((f) => !files.includes(f))}
                onAdd={(f) => setFiles((prev) => (prev.includes(f) ? prev : [...prev, f]))}
              />
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{t('review.propose.branchScopeHint')}</p>
          )}
        </section>

        <div className="relative grid gap-2" onPaste={attach.onPaste} {...attach.bind}>
          <DropOverlay
            drag={attach.drag}
            title={t('shell.dropzone.attach')}
            hint={t('review.propose.filesHint', { count: attach.max })}
          />
          <div className="flex items-center gap-2">
            <label
              htmlFor="propose-request"
              className="flex-1 text-xs font-medium text-muted-foreground"
            >
              {conversation.length > 0
                ? t('review.propose.requestOptional')
                : t('review.propose.request')}
            </label>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-1.5"
              aria-label={t('mention.button')}
              title={t('mention.buttonHint')}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => requestField.current?.mention()}
            >
              <AtSign className="size-3.5" aria-hidden />
            </Button>
          </div>
          <MentionField
            ref={requestField}
            id="propose-request"
            value={request}
            onValueChange={setRequest}
            placeholder={
              conversation.length > 0
                ? t('review.propose.placeholderChat')
                : scope === 'files'
                  ? t('review.propose.placeholderFiles')
                  : t('review.propose.placeholderBranch')
            }
            maxLength={8000}
            rows={4}
            className="min-h-24"
            boxClassName="bg-background"
            mention={{ ...mention, attached: attachedTokens(attach.files) }}
          />
          <p className="text-2xs text-muted-foreground">{t('mention.instructionsHint')}</p>
          <ImageStrip
            attach={attach}
            disabled={pending}
            hint={t('review.propose.filesHint', { count: attach.max })}
          />
        </div>
        <SurfaceAgentSwitch surface="reviewAssist" className="justify-self-start" />
        <Button
          size="sm"
          variant={prompt ? 'outline' : 'default'}
          className="justify-self-start"
          disabled={!canWrite || pending}
          onClick={write}
        >
          {pending && !sending ? (
            <Spinner className="size-3.5" aria-hidden />
          ) : (
            <Sparkles className="size-3.5" aria-hidden />
          )}
          {prompt ? t('review.propose.writeAgain') : t('review.propose.write')}
        </Button>
        <AiInfo feature="propose-change" className="justify-self-start" />

        {prompt && (
          <div className="grid gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              {t('review.propose.promptLabel')}
            </span>
            <Textarea
              value={prompt}
              onChange={(e) => {
                setPrompt(e.target.value);
                setResult((r) => (r?.sent ? null : r));
              }}
              className="min-h-56 bg-background font-mono text-xs"
              aria-label={t('review.propose.promptAria')}
            />
            {result?.generatedBy && <GeneratedBy by={result.generatedBy} />}
            <p className="text-2xs text-muted-foreground">{t('review.propose.commitOnly')}</p>
            {mrSession && (
              <label className="flex cursor-pointer flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <Switch checked={fresh} disabled={pending} onCheckedChange={setFresh} />
                <span>{t('review.propose.newSession')}</span>
                {!fresh && (
                  <span>
                    {t('review.propose.continues', { state: sessionStateLabel(mrSession) })}
                  </span>
                )}
              </label>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={!prompt.trim() || pending} onClick={() => void send()}>
                {sending ? (
                  <Spinner className="size-3.5" aria-hidden />
                ) : (
                  <SendHorizontal className="size-3.5" aria-hidden />
                )}
                {t('review.propose.send')}
              </Button>
              <Button size="sm" variant="outline" onClick={() => void copy()}>
                {copied ? (
                  <Check className="size-3.5" aria-hidden />
                ) : (
                  <Copy className="size-3.5" aria-hidden />
                )}
                {copied ? t('review.propose.copied') : t('review.propose.copy')}
              </Button>
            </div>
          </div>
        )}

        {propose.error && (
          <p className="text-xs text-destructive">{describeError(propose.error)}</p>
        )}
        {result && !result.sent && result.reason && (
          <p className="text-xs text-warning">
            {t('review.propose.notSent', { reason: result.reason })}
          </p>
        )}
        {result?.sent && (
          <p className="text-xs text-success">
            {t('review.propose.sent')}{' '}
            {result.workspaceId && (
              <Link
                className="underline underline-offset-4"
                to={
                  result.sessionId
                    ? sessionHref(
                        { id: result.sessionId, workspaceId: result.workspaceId },
                        `${pathname}${search}`,
                      )
                    : `/cockpit?ws=${encodeURIComponent(result.workspaceId)}&tab=agent`
                }
              >
                {t('review.propose.openSession')}
              </Link>
            )}
          </p>
        )}
      </div>
    </>
  );
}
