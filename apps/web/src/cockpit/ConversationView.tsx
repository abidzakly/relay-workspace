import {
  AlertTriangle,
  Check,
  ChevronRight,
  CircleStop,
  Ellipsis,
  Layers,
  Paperclip,
  SendHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import {
  AGENT_LABELS,
  ENGINE_CAPS,
  agentModelLabel,
  isConversationKind,
  type ConversationCommand,
  type ConversationMode,
} from '@relay/shared';
import { DropOverlay } from '@/components/dropzone/DropOverlay';
import { useDropzone } from '@/components/dropzone/useDropzone';
import { Markdown } from '@/components/Markdown';
import { MicButton } from '@/components/MicButton';
import { useModelFallbackStore } from '@/components/ModelFallbackAlert';
import { PickRow } from '@/components/PickRow';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { type DocAsk, type DocItem, type DocTool, useConversation } from '@/lib/conversation';
import { deckPath } from '@/lib/deckApi';
import { describeError } from '@/lib/api';
import { sendInput, sendPrompt, useKillSession, type SessionView } from '@/lib/sessionApi';
import { IS_MAC } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import {
  addFiles,
  ATTACH_FILES_MAX,
  AttachmentList,
  removeFile,
  revokePreviews,
  toAttachments,
  useRevokeOnUnmount,
  type AttachFile,
} from './attachments';
import {
  collectExport,
  ExportCard,
  ExportMenu,
  exportDone,
  exportModeOf,
  exportPrompt,
  ExportRequestChip,
} from './ChatExport';
import { BenchBackLink } from './BenchBackLink';
import { MrBackLink } from './MrBackLink';
import { PhaseTrack, phaseOf, phaseProgress } from './PhaseTrack';
import { useCoarsePointer } from '@/workspace/useMedia';
import { Spinner } from '@/components/loading';

/**
 * An agent session (Claude or Cursor) as a calm document on the Cockpit's focus sheet: a progress track on top, one
 * reading column, the agent's words as coloured prose, tool activity folded into a quiet line, earlier turns folded
 * away, and at most one decision at a time. The editor at the bottom behaves like an editor: Enter is a new line.
 */

const MODE_LABEL: Record<ConversationMode, string> = {
  plan: 'Plan first',
  acceptEdits: 'Allow everything',
};

const MODELS = [
  { value: 'default', label: 'Default model' },
  { value: 'opus', label: 'Opus' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'haiku', label: 'Haiku' },
];

/** The picker's options, plus the session's model when it is a full id the list doesn't name. */
function modelOptions(current: string | null) {
  if (!current || MODELS.some((m) => m.value === current)) return MODELS;
  return [...MODELS, { value: current, label: agentModelLabel(current) }];
}

/** Long prompts (a card's rules, a whole review thread) start folded. */
const USER_FOLD_LINES = 6;
/** Turns shown open; older ones fold behind one "Show earlier turns" button. */
const OPEN_TURNS = 2;

function statusOf(s: SessionView, mode: ConversationMode, deciding: boolean) {
  if (s.state === 'exited' && s.restorable)
    return { label: 'Paused: reply to continue', dot: 'bg-muted-foreground' };
  if (s.state === 'exited') return { label: 'Session ended', dot: 'bg-muted-foreground' };
  if (deciding) return { label: 'Waiting for your decision', dot: 'bg-primary' };
  if (s.state === 'running') {
    return {
      label: mode === 'plan' ? 'Planning…' : 'Working…',
      dot: 'bg-moss motion-safe:animate-pulse',
    };
  }
  return { label: 'Your turn', dot: 'bg-moss' };
}

function UserBlock({ text, turn }: { text: string; turn: number }) {
  const { t } = useTranslation();
  const lines = text.split('\n');
  const long = lines.length > USER_FOLD_LINES;
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-surface border border-emphasis/15 bg-emphasis/[0.06] px-4 py-3 text-base leading-7">
      <p className="type-micro text-emphasis">{t('cockpit.turn.you', { n: turn })}</p>
      <p className="break-words whitespace-pre-wrap">
        {long && !open ? `${lines.slice(0, USER_FOLD_LINES).join('\n')}…` : text}
      </p>
      {long && (
        <button
          type="button"
          className="mt-1 text-xs text-muted-foreground underline-offset-4 hover:underline"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'Show less' : `Show all ${lines.length} lines`}
        </button>
      )}
    </div>
  );
}

function toolsLine(tools: DocTool[]): string {
  const count = (names: string[]) => tools.filter((t) => names.includes(t.name)).length;
  const parts = [
    [count(['Read']), 'read'],
    [count(['Edit', 'Write', 'NotebookEdit']), 'changed'],
    [count(['Grep', 'Glob']), 'search'],
    [count(['Bash']), 'command'],
  ] as const;
  const known = parts
    .filter(([n]) => n > 0)
    .map(([n, what]) =>
      what === 'read'
        ? `Read ${n} file${n === 1 ? '' : 's'}`
        : what === 'changed'
          ? `changed ${n} file${n === 1 ? '' : 's'}`
          : what === 'search'
            ? `ran ${n} search${n === 1 ? '' : 'es'}`
            : `ran ${n} command${n === 1 ? '' : 's'}`,
    );
  const other = tools.length - parts.reduce((sum, [n]) => sum + n, 0);
  if (other > 0) known.push(`${other} other step${other === 1 ? '' : 's'}`);
  const line = known.join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

function ToolsLine({ tools }: { tools: DocTool[] }) {
  const running = tools.some((t) => t.state === 'running');
  const failed = tools.filter((t) => t.state === 'error').length;
  return (
    <details className="group text-sm text-muted-foreground">
      <summary className="inline-flex max-w-full cursor-pointer list-none items-center gap-1.5 rounded-full border border-dashed border-border px-3 py-1 hover:border-foreground/30 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&::-webkit-details-marker]:hidden">
        {running ? (
          <Spinner className="size-3.5 shrink-0" aria-hidden />
        ) : (
          <ChevronRight
            className="size-3.5 shrink-0 transition-transform group-open:rotate-90"
            aria-hidden
          />
        )}
        <span>{toolsLine(tools)}</span>
        {failed > 0 && <span className="text-destructive">· {failed} failed</span>}
      </summary>
      <ul className="mt-2 grid gap-1 rounded-surface bg-muted/60 px-4 py-2.5">
        {tools.map((t) => (
          <li key={t.id} className="min-w-0">
            <span
              className={cn(
                'font-mono text-xs [overflow-wrap:anywhere]',
                t.state === 'error' && 'text-destructive',
              )}
            >
              {t.summary}
            </span>
            {t.output && t.state === 'error' && (
              <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap">
                {t.output}
              </pre>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

const ASK_DONE_LABEL: Record<NonNullable<DocAsk['outcome']>, string> = {
  approved: 'Plan approved',
  revised: 'Plan sent back with your changes',
  rejected: 'Plan rejected',
  allowed: 'Allowed',
  denied: 'Denied',
  answered: 'Answered',
  cancelled: 'No longer needed',
};

function PlanActions({
  answer,
  exec,
}: {
  answer: (a: { allow: boolean; message?: string; execModel?: boolean }) => void;
  exec?: { model: string; effort: string | null } | null;
}) {
  const [revising, setRevising] = useState(false);
  const [note, setNote] = useState('');
  if (revising) {
    return (
      <div className="grid gap-2">
        <Textarea
          autoFocus
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="What should change in this plan?"
          aria-label="What should change in this plan?"
          className="min-h-24 text-base"
        />
        <div className="flex flex-wrap gap-2">
          <Button disabled={!note.trim()} onClick={() => answer({ allow: false, message: note })}>
            Send changes
          </Button>
          <Button variant="ghost" onClick={() => setRevising(false)}>
            Back
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        {exec ? (
          <>
            <Button onClick={() => answer({ allow: true, execModel: true })}>
              <Check className="size-4" aria-hidden /> Approve, run on {agentModelLabel(exec.model)}
              {exec.effort ? ` (${exec.effort})` : ''}
            </Button>
            <Button variant="outline" onClick={() => answer({ allow: true, execModel: false })}>
              <Check className="size-4" aria-hidden /> Approve, keep current model
            </Button>
          </>
        ) : (
          <Button onClick={() => answer({ allow: true })}>
            <Check className="size-4" aria-hidden /> Approve
          </Button>
        )}
        <Button variant="outline" onClick={() => setRevising(true)}>
          Propose Changes
        </Button>
        <Button variant="ghost" onClick={() => answer({ allow: false })}>
          Reject
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        After approval, the agent carries out the plan without asking.
      </p>
    </div>
  );
}

function QuestionActions({
  ask,
  answer,
}: {
  ask: DocAsk;
  answer: (a: { allow: boolean; answers?: Record<string, string> }) => void;
}) {
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const toggle = (q: string, label: string, multi: boolean) =>
    setPicked((prev) => {
      const cur = prev[q] ?? [];
      if (!multi) return { ...prev, [q]: [label] };
      return {
        ...prev,
        [q]: cur.includes(label) ? cur.filter((l) => l !== label) : [...cur, label],
      };
    });
  const complete = ask.questions.every((q) => (picked[q.question]?.length ?? 0) > 0);
  return (
    <div className="grid gap-4">
      {ask.questions.map((q) => (
        <fieldset key={q.question} className="grid gap-2">
          <legend className="mb-1 text-base leading-6">{q.question}</legend>
          {q.options.map((o) => {
            const on = picked[q.question]?.includes(o.label) ?? false;
            return (
              <PickRow
                key={o.label}
                size="sm"
                selected={on}
                onSelect={() => toggle(q.question, o.label, q.multiSelect)}
                title={o.label}
                meta={o.description || null}
                className={cn('pick-wrap', q.multiSelect && 'pick-multi')}
                pickedLabel=""
              />
            );
          })}
        </fieldset>
      ))}
      <div>
        <Button
          disabled={!complete}
          onClick={() =>
            answer({
              allow: true,
              answers: Object.fromEntries(
                Object.entries(picked).map(([q, labels]) => [q, labels.join(', ')]),
              ),
            })
          }
        >
          Send answer
        </Button>
      </div>
    </div>
  );
}

function AskCard({
  ask,
  paused,
  onCommand,
}: {
  ask: DocAsk;
  paused: boolean;
  onCommand: (c: ConversationCommand) => void;
}) {
  const { t } = useTranslation();
  if (ask.outcome) {
    return (
      <div className="grid gap-2">
        {ask.plan && <Markdown source={ask.plan} className="ck-prose" />}
        <p className="text-sm text-muted-foreground">
          {ask.ask === 'permission' ? `${ask.summary}: ` : ''}
          {ASK_DONE_LABEL[ask.outcome]}
        </p>
      </div>
    );
  }
  const answer = (a: {
    allow: boolean;
    message?: string;
    remember?: boolean;
    execModel?: boolean;
    answers?: Record<string, string>;
  }) => onCommand({ type: 'answer', id: ask.id, ...a });
  return (
    <section
      className="grid gap-3 rounded-surface border border-emphasis/35 bg-emphasis/[0.07] p-4 shadow-rest"
      aria-label={ask.summary}
    >
      <p className="text-sm font-semibold text-emphasis">{ask.summary}</p>
      {paused && <p className="text-xs text-muted-foreground">{t('cockpit.ask.staleHint')}</p>}
      {ask.plan && <Markdown source={ask.plan} className="ck-prose" />}
      {ask.detail && (
        <pre className="overflow-x-auto rounded-lg bg-muted p-2.5 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
          {ask.detail}
        </pre>
      )}
      {ask.ask === 'plan' && <PlanActions answer={answer} exec={ask.exec} />}
      {ask.ask === 'question' && <QuestionActions ask={ask} answer={answer} />}
      {ask.ask === 'permission' && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => answer({ allow: true })}>Allow</Button>
          {ask.canRemember && (
            <Button variant="outline" onClick={() => answer({ allow: true, remember: true })}>
              Allow for this session
            </Button>
          )}
          <Button variant="ghost" onClick={() => answer({ allow: false })}>
            Deny
          </Button>
        </div>
      )}
    </section>
  );
}

function Block({
  item,
  turn,
  paused,
  onCommand,
}: {
  item: DocItem;
  /** This item's turn number (1 for the first message). */
  turn: number;
  /** The host restarted since: an open ask's answer goes to the resumed agent as a message. */
  paused: boolean;
  onCommand: (c: ConversationCommand) => void;
}) {
  switch (item.kind) {
    case 'user': {
      const mode = exportModeOf(item.text);
      return mode ? <ExportRequestChip mode={mode} /> : <UserBlock text={item.text} turn={turn} />;
    }
    case 'text':
      return <Markdown source={item.text} className="ck-prose" />;
    case 'tools':
      return <ToolsLine tools={item.tools} />;
    case 'ask':
      return <AskCard ask={item.ask} paused={paused} onCommand={onCommand} />;
    case 'fallback':
      return <FallbackNote item={item} />;
    case 'notice':
      return (
        <p
          className={cn(
            'flex items-start gap-1.5 text-sm [overflow-wrap:anywhere]',
            item.level === 'error' ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {item.level === 'error' && (
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          )}
          {item.text}
        </p>
      );
  }
}

/** The copy/save card that closes an export reply, when `i` is that reply's last item and the reply is done. */
function exportCardAfter(items: readonly DocItem[], i: number, working: boolean, title: string) {
  if (items[i]?.kind === 'user') return null;
  const next = items[i + 1];
  if (next && next.kind !== 'user') return null;
  let j = i;
  while (j >= 0 && items[j]!.kind !== 'user') j--;
  const request = items[j];
  const mode = request?.kind === 'user' ? exportModeOf(request.text) : null;
  if (!mode || !exportDone(items, j, working)) return null;
  return <ExportCard mode={mode} markdown={collectExport(items, j)} title={title} />;
}

/** A refused model in the transcript: a calm callout, and the corner alert once. */
function FallbackNote({ item }: { item: Extract<DocItem, { kind: 'fallback' }> }) {
  useEffect(() => {
    useModelFallbackStore
      .getState()
      .push({ agent: item.agent, from: item.from, to: item.to, reason: item.reason });
  }, [item]);
  const { t } = useTranslation();
  const to =
    item.to === 'default'
      ? t('cockpit.fallback.defaultModel')
      : item.to === 'auto'
        ? 'Auto'
        : agentModelLabel(item.to);
  return (
    <Alert variant="warning" size="sm" role="status" className="flex items-start gap-2.5 text-sm">
      <Sparkles className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
      <AlertDescription className="min-w-0">
        <Trans
          i18nKey="cockpit.fallback.note"
          values={{ from: agentModelLabel(item.from), reason: item.reason }}
          components={[<span key="from" className="font-medium" />]}
        />{' '}
        <span className="text-muted-foreground">{t('cockpit.fallback.switched', { to })}</span>
      </AlertDescription>
    </Alert>
  );
}

const readDraft = (key: string): string => {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
};
const writeDraft = (key: string, text: string): void => {
  try {
    if (text) localStorage.setItem(key, text);
    else localStorage.removeItem(key);
  } catch {
    /* the draft only lives on screen */
  }
};

function Editor({
  sessionId,
  placeholder,
  size,
  onSend,
}: {
  sessionId: string;
  placeholder: string;
  /** Small while a decision waits above it, so the decision stays the one thing to look at. */
  size: 'small' | 'normal' | 'large';
  /** Resolves true once the message (and its files) reached the agent. */
  onSend: (text: string, files: readonly AttachFile[]) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const key = `cockpit-draft:${sessionId}`;
  const [text, setText] = useState(() => readDraft(key));
  const [files, setFiles] = useState<AttachFile[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const touch = useCoarsePointer();
  const ref = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  useRevokeOnUnmount(files);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text, size]);
  const change = (v: string) => {
    setText(v);
    writeDraft(key, v);
  };
  const add = (list: Iterable<File>) => {
    const r = addFiles(files, list);
    setFileError(r.error);
    setFiles(r.files);
  };
  const onPaste = (e: ClipboardEvent) => {
    const pasted = [...e.clipboardData.files];
    if (pasted.length === 0) return;
    e.preventDefault();
    add(pasted);
  };
  const dz = useDropzone({ maxFiles: ATTACH_FILES_MAX - files.length }, add, setFileError);
  const canSend = !sending && (!!text.trim() || files.length > 0);
  const submit = () => {
    if (!canSend) return;
    const message = text.trim() || 'See the attached files.';
    const sent = files;
    change('');
    if (sent.length === 0) {
      void onSend(message, sent);
      return;
    }
    // Files stay on screen until they reached the agent, so a failed send can be retried.
    setSending(true);
    void onSend(message, sent).then((ok) => {
      setSending(false);
      if (!ok) {
        if (message !== 'See the attached files.') change(message);
        return;
      }
      revokePreviews(sent);
      setFiles((cur) => cur.filter((f) => !sent.includes(f)));
      setFileError(null);
    });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      submit();
    }
  };
  return (
    <div
      className={cn(
        'relative rounded-surface border bg-popover shadow-rest transition-shadow focus-within:shadow-lift focus-within:ring-1 focus-within:ring-ring/40',
      )}
      {...dz.bind}
    >
      <DropOverlay
        drag={dz.drag}
        title={t('shell.dropzone.attach')}
        hint={t('shell.upload.filesHint', { count: ATTACH_FILES_MAX })}
      />
      {files.length > 0 && (
        <div className="px-4 pt-3">
          <AttachmentList
            files={files}
            onRemove={(id) => setFiles((cur) => removeFile(cur, id))}
            disabled={sending}
          />
        </div>
      )}
      <textarea
        ref={ref}
        value={text}
        rows={size === 'small' ? 1 : size === 'large' ? 5 : 2}
        onChange={(e) => change(e.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        placeholder={placeholder}
        aria-label="Message to the agent"
        className="block max-h-[40dvh] w-full resize-none overflow-y-auto bg-transparent px-4 pt-3.5 pb-1 text-base leading-7 outline-none placeholder:text-muted-foreground"
      />
      <div className="flex items-center gap-2 px-2.5 pb-2.5">
        {!touch && (
          <span className="pl-1.5 text-xs text-muted-foreground">
            {IS_MAC ? '⌘↵' : 'Ctrl+Enter'} to send
          </span>
        )}
        {fileError && <span className="text-xs text-destructive">{fileError}</span>}
        <span className="ml-auto" />
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="rounded-xl px-2"
          aria-label={t('shell.upload.attachFiles')}
          title={t('shell.upload.attachFilesHint', { count: ATTACH_FILES_MAX })}
          disabled={sending || files.length >= ATTACH_FILES_MAX}
          onClick={() => picker.current?.click()}
        >
          <Paperclip className="size-4" aria-hidden />
        </Button>
        <input
          ref={picker}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) add(e.target.files);
            e.target.value = '';
          }}
        />
        <MicButton onText={(spoken) => change(text ? `${text} ${spoken}` : spoken)} />
        <Button
          size="sm"
          className="rounded-xl"
          disabled={!canSend}
          aria-busy={sending}
          onClick={submit}
        >
          {sending ? (
            <Spinner className="size-4" aria-hidden />
          ) : (
            <SendHorizontal className="size-4" aria-hidden />
          )}{' '}
          Send
        </Button>
      </div>
    </div>
  );
}

export function ConversationView({ s, returnTo }: { s: SessionView; returnTo?: string | null }) {
  const { t } = useTranslation();
  const doc = useConversation(s.id);
  const kill = useKillSession();
  const [showEarlier, setShowEarlier] = useState(false);
  // On a phone the session controls fold behind one button, so the chat keeps the room.
  const [controlsOpen, setControlsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  // Paused = the host restarted: the chat is kept and the next message resumes the agent.
  const paused = s.state === 'exited' && !!s.restorable;
  const exited = s.state === 'exited' && !paused;
  const deciding = doc.items.some((it) => it.kind === 'ask' && !it.ask.outcome);
  const status = statusOf(s, doc.mode, deciding);
  const working = !exited && s.state === 'running';
  const turn = s.turn;
  const empty = doc.items.length === 0;
  const phase = phaseOf(s, doc.items, doc.mode);
  // Turn number of each item, and where the open turns start: earlier ones fold behind one button.
  const turns: number[] = [];
  const starts: number[] = [];
  doc.items.forEach((it, i) => {
    if (it.kind === 'user') starts.push(i);
    turns.push(starts.length);
  });
  const foldBefore =
    showEarlier || starts.length <= OPEN_TURNS ? 0 : starts[starts.length - OPEN_TURNS]!;
  const foldedTurns = foldBefore > 0 ? turns[foldBefore]! - 1 : 0;

  // Follow the newest text, unless the reader scrolled up to read something.
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [doc.items]);

  const fail = (e: unknown) => setError(describeError(e));
  const onCommand = (c: ConversationCommand) => {
    setError(null);
    void sendInput(s.id, JSON.stringify(c)).catch(fail);
  };
  const onSend = async (text: string, files: readonly AttachFile[]): Promise<boolean> => {
    setError(null);
    stick.current = true;
    try {
      await sendPrompt(s.id, text, files.length > 0 ? await toAttachments(files) : undefined);
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 sm:gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
        <PhaseTrack now={phase.now} done={phase.done} planned={phase.planned} />
        <span className="flex min-w-0 items-center gap-1.5">
          <span className={cn('size-2 shrink-0 rounded-full', status.dot)} aria-hidden />
          <span
            className={cn(
              'truncate text-sm',
              phase.needsYou ? 'font-semibold text-emphasis' : 'text-foreground',
            )}
            role="status"
          >
            {status.label}
          </span>
        </span>
        <MrBackLink s={s} />
        <BenchBackLink to={returnTo} />
        {/* On a phone: Stop stays at hand, the other controls open from one button. */}
        <span className="ml-auto flex shrink-0 items-center gap-1 sm:hidden">
          {working && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2"
              onClick={() => onCommand({ type: 'interrupt' })}
            >
              <CircleStop className="size-3.5" aria-hidden /> {t('cockpit.controls.stop')}
            </Button>
          )}
          <Button
            size="icon"
            variant="ghost"
            className="size-7"
            aria-label={t('cockpit.controls.label')}
            title={t('cockpit.controls.label')}
            aria-expanded={controlsOpen}
            onClick={() => setControlsOpen((o) => !o)}
          >
            <Ellipsis className="size-4" aria-hidden />
          </Button>
        </span>
        {/* The controls: one scrolling row on a phone (folded until asked for), pushed right on a desk. */}
        <div
          className={cn(
            'flex shrink-0 items-center gap-2 overflow-x-auto [scrollbar-width:none] max-sm:w-full sm:ml-auto',
            !controlsOpen && 'max-sm:hidden',
          )}
        >
          {!exited && !paused && (
            <>
              <Select
                aria-label="How the agent works"
                className="h-8 w-auto text-xs"
                value={doc.mode}
                onChange={(e) =>
                  onCommand({ type: 'mode', mode: e.target.value as ConversationMode })
                }
              >
                {Object.entries(MODE_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
              {isConversationKind(s.kind) && !ENGINE_CAPS[s.kind].liveModelSwitch ? (
                // Cursor and Antigravity keep the model they started on (one headless run per turn, no live switch).
                <span
                  className="text-xs text-muted-foreground"
                  title={`${AGENT_LABELS[s.kind]} model`}
                >
                  {doc.model ?? AGENT_LABELS[s.kind]}
                </span>
              ) : (
                <Select
                  aria-label="Model"
                  className="h-8 w-auto text-xs"
                  value={doc.model ?? 'default'}
                  onChange={(e) =>
                    onCommand({
                      type: 'model',
                      model: e.target.value as Extract<
                        ConversationCommand,
                        { type: 'model' }
                      >['model'],
                    })
                  }
                >
                  {modelOptions(doc.model).map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              )}
            </>
          )}
          {working && (
            <Button
              size="sm"
              variant="outline"
              className="h-8 max-sm:hidden"
              onClick={() => onCommand({ type: 'interrupt' })}
            >
              <CircleStop className="size-3.5" aria-hidden /> {t('cockpit.controls.stop')}
            </Button>
          )}
          <ExportMenu
            disabled={exited || empty || working || deciding}
            onExport={(mode) => void onSend(exportPrompt(mode), [])}
          />
          <Button
            size="sm"
            variant="ghost"
            className="h-8 px-2"
            disabled={kill.isPending}
            aria-busy={kill.isPending}
            onClick={() => {
              setError(null);
              kill.mutate(s.id, { onError: fail });
            }}
          >
            {kill.isPending ? (
              <Spinner className="size-3.5" aria-hidden />
            ) : (
              <X className="size-3.5" aria-hidden />
            )}{' '}
            {kill.isPending ? (exited ? 'Closing…' : 'Ending…') : exited ? 'Close' : 'End session'}
          </Button>
        </div>
      </div>
      <div
        className="ck-meter -mx-2.5 md:-mx-6"
        data-live={working ? '' : undefined}
        role="presentation"
      >
        <span style={{ transform: `scaleX(${phaseProgress(phase.now, phase.done)})` }} />
      </div>

      {/* A new session: the question and the editor sit together in the middle, like an empty page. */}
      <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col gap-3', empty && 'justify-center')}>
        <div
          ref={scroller}
          className={cn('min-h-0 overflow-y-auto', !empty && 'flex-1')}
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
        >
          <div className="mx-auto grid w-full max-w-2xl grid-cols-[minmax(0,1fr)] gap-5 px-1 py-2">
            {empty && (
              <div className="grid gap-1 pb-3 text-center">
                <p className="text-xl font-medium tracking-tight">What should we work on?</p>
                <p className="text-sm text-muted-foreground">
                  The agent reads the code and brings you a plan first. Nothing changes until you
                  approve it.
                </p>
              </div>
            )}
            {foldedTurns > 0 && (
              <button
                type="button"
                onClick={() => setShowEarlier(true)}
                className="mx-auto flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <ChevronRight className="size-3.5 -rotate-90" aria-hidden />
                {t('cockpit.turn.earlier', { count: foldedTurns })}
              </button>
            )}
            {doc.items.map((item, i) =>
              i < foldBefore ? null : (
                <Fragment key={i}>
                  <Block item={item} turn={turns[i]!} paused={paused} onCommand={onCommand} />
                  {exportCardAfter(doc.items, i, working, s.title)}
                </Fragment>
              ),
            )}
            {working && doc.items.length > 0 && doc.items.at(-1)?.kind !== 'tools' && (
              <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <Spinner className="size-3.5" aria-hidden />
                {status.label}
              </p>
            )}
          </div>
        </div>

        <div className="mx-auto grid w-full max-w-2xl grid-cols-[minmax(0,1fr)] gap-2">
          {s.waiting && turn && !turn.reviewed && (turn.files ?? 0) > 0 && (
            <Link
              to={deckPath({
                kind: 'local',
                workspaceId: s.workspaceId,
                mode: 'turn',
                ...(turn.checkpoint ? { base: String(turn.checkpoint) } : {}),
              })}
              state={{ from: `/cockpit?session=${s.id}` }}
              className="flex items-center gap-2 rounded-xl border px-3 py-2 text-sm hover:bg-accent/50"
            >
              <Layers className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate">
                {turn.headline ??
                  `${turn.files} file${turn.files === 1 ? '' : 's'} changed in this turn`}
              </span>
              <span className="shrink-0 font-medium text-primary-ink">Review →</span>
            </Link>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
          {exited ? (
            <p className="py-2 text-center text-sm text-muted-foreground">
              This session has ended. Start a new one to continue.
            </p>
          ) : (
            <Editor
              sessionId={s.id}
              onSend={onSend}
              size={deciding ? 'small' : empty ? 'large' : 'normal'}
              placeholder={
                deciding
                  ? 'Decide above, or add a note for the agent…'
                  : working
                    ? 'Add something for the agent to pick up next…'
                    : empty
                      ? 'Describe the task…'
                      : 'Reply to the agent…'
              }
            />
          )}
        </div>
      </div>
    </div>
  );
}
