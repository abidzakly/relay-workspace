import {
  AlertTriangle,
  ArrowDown,
  BookOpen,
  CheckCheck,
  AtSign,
  Check,
  ChevronRight,
  Ellipsis,
  FileText,
  ListTree,
  Lock,
  MessageCircle,
  MessageSquareQuote,
  MessagesSquare,
  Paperclip,
  PenLine,
  RotateCcw,
  SendHorizontal,
  Sparkles,
  Square,
  SquareArrowOutUpRight,
  X,
} from 'lucide-react';
import {
  HandoffMarker,
  LimitMarker,
  SessionAgentSwitch,
  SessionIdContext,
} from './SessionAgentSwitch';
import { TaskChip } from './TaskChip';
import { ReplyBy, SessionReplyAgent } from './ReplyBy';
import { ShipChip } from './ShipChip';
import { FigmaLinkPrompt } from './ChatFigmaAccess';
import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { TFunction } from 'i18next';
import { Trans, useTranslation } from 'react-i18next';
import {
  AGENT_LABELS,
  ENGINE_CAPS,
  agentModelLabel,
  grillOf,
  isConversationKind,
  parseRelayActions,
  parseRelayQuestions,
  parseRelayTasks,
  parseThreadReplies,
  splitAttachmentPaths,
  withAttachmentPaths,
  withoutEditBrief,
  type BranchFiles,
  type BranchFilesCheck,
  withGrill,
  formatQuoteMessage,
  splitLeadingBlockquote,
  type ConversationCommand,
  type ConversationMode,
  type SessionAgentRef,
  type NotionDocLink,
} from '@relay/shared';
import { CockpitQuoteBar, quotePreviewBody, type PendingCockpitQuote } from './CockpitQuoteBar';
import { ImageStrip } from '@/components/attach/ImageStrip';
import { useImageAttach, type ImageAttach } from '@/components/attach/useImageAttach';
import { DropOverlay } from '@/components/dropzone/DropOverlay';
import { useDropzone } from '@/components/dropzone/useDropzone';
import { Markdown } from '@/components/Markdown';
import { Stamp } from '@/components/Stamp';
import { usePeopleMention } from '@/components/mention/usePeopleMention';
import { useWsMention } from '@/components/mention/useWsMention';
import { useSessionMention } from '@/components/mention/useSessionMention';
import { type MentionTextMark } from '@/components/mention/MentionText';
import { UserMarkdown } from './UserMarkdown';
import { ChatActions } from './ChatActions';
import { KeyPointsPanel, KeyPointsToggle } from './keyPoints/KeyPointsPanel';
import { useKeyPoints, usePendingJump } from './keyPoints/keyPointsApi';
import { jumpToTurn, turnInView } from './keyPoints/jump';
import { attachToken } from '@/components/mention/mentionParse';
import { RichField, type RichFieldHandle } from '@/components/richComposer/RichField';
import { RichBox } from '@/components/richComposer/RichBox';
import { minifyJsonBlocks } from '@/components/richComposer/markdown';
import { bigTableRows, tableAsCsv } from '@/components/richComposer/paste';
import { baseName } from '@/components/mention/mentionParse';
import { MrMentionContext } from '@/components/mention/mrMentionContext';
import { sortMentionMrs, type MentionMr } from '@/components/mention/mrTone';
import type { MentionFigma, MentionNotion } from '@/components/mention/types';
import {
  notionLinksOf,
  notionMentionsOf,
  useNotionProblems,
  type NotionRow,
} from '@/components/notion/NotionDocsField';
import { ChatNotionDocs } from './ChatNotionAttach';
import { useRepoMrs } from '@/components/mention/useRepoMrs';
import { MicButton } from '@/components/MicButton';
import { useModelFallbackStore } from '@/components/ModelFallbackAlert';
import { PickRow } from '@/components/PickRow';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Select } from '@/components/ui/select';
import {
  type ConversationVersions,
  type DocAsk,
  type DocItem,
  type DocReplyBy,
  type DocTool,
  useConversation,
} from '@/lib/conversation';
import { EditBox, FilesDialog, VersionSwitch, filesDiffer } from './PromptVersions';
import { saveWsAttachments, useWorkspaces, useWsTree } from '@/lib/cockpitApi';
import { describeError } from '@/lib/api';
import {
  branchCheck,
  branchSession,
  sendInput,
  sendPrompt,
  useKillSession,
  useSessions,
  useSplitSession,
  type SessionView,
} from '@/lib/sessionApi';
import { useNavigate } from 'react-router';
import { sessionHref } from '@/lib/mrSessions';
import {
  CONTEXT_SPLIT_PCT,
  ContextMeter,
  SessionContextUsage,
  contextPct,
  useSessionContextUsage,
} from './ContextMeter';
import { ContinuedBanner } from './ContinuedBanner';
import { useEndParts } from './EndPartsDialog';
import { chainToEnd } from './sessionParts';
import { sessionLabel } from './SessionDock';
import { useBulkSessions } from '@/lib/bulkSessions';
import { AnsweredList, AskRoundsSource } from './AnsweredRounds';
import {
  ComposerSuggestion,
  useDismissedSuggestions,
  type ComposerSuggestProps,
} from './suggest/ComposerSuggestion';
import { ATTACH_MIN_LINES } from './suggest/heuristics';
import { isChat, sessionModeOf, type ComposerMode } from '@/lib/chatApi';
import { IS_MAC } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import {
  addFiles,
  attachedTokens,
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
import { clearAskDraft, readAskDraft, writeAskDraft } from './askDraft';
import { CreateMrChip } from './CreateMrChip';
import { RelayRebuildCard } from '@/components/relayBuild/RelayRebuildCard';
import { nextMode, parseModeCommand, slashMatches, type ModeWord } from './modeCommand';
import { ModeChip, SlashModeList, slashKeys } from './ModeMenu';
import { COMPOSER_MODES, ModeToggle } from './ModeToggle';
import {
  clearPausedPicks,
  pausedPickCommands,
  readPausedPicks,
  writePausedPicks,
  type ModelPick,
  type PausedPicks,
} from './pausedPicks';
import { MrBackLink } from './MrBackLink';
import { mrPushOwnsPush } from './MrPushStep';
import { ActionsBox } from './ActionsBox';
import { setChatAllows } from './actionsAllow';
import { useActionDraft } from './actionDraft';
import { ThreadReplies, ThreadReplyTarget } from './ThreadReplies';
import { PhaseTrack, phaseOf, phaseProgress } from './PhaseTrack';
import { useCoarsePointer } from '@/workspace/useMedia';
import { Spinner } from '@/components/loading';
import { RunPanel, type RunDraft } from './RunPanel';
import { stashPendingDraft, takePendingDraft } from '@/lib/pendingDraft';
import { ImagePreview } from './ImagePreview';
import { useMarkAgain } from './markAgain';
import {
  allMarks,
  fitsLimit,
  MARK_HEX,
  markHexes,
  markTokens,
  parseLegend,
  nextMarkId,
  splitLegend,
  withMarks,
  type Mark,
} from './marks';
import { useDraftHandoff } from './draftHandoff';
import { useVoiceRun } from './voiceRun';

/**
 * An agent session (Claude or Cursor) as a calm document on the Cockpit's focus sheet: a progress track on top, one
 * reading column, the agent's words as coloured prose, tool activity folded into a quiet line, earlier turns folded
 * away, and at most one decision at a time. The editor at the bottom behaves like an editor: Enter is a new line.
 */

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
/** The chat column's width (px) from which key points sit beside it instead of over it. */
const RAIL_MIN_WIDTH = 1100;
const RAIL_KEY = 'relay.cockpit.keypoints-rail';

function readRailOpen(): boolean {
  try {
    return localStorage.getItem(RAIL_KEY) !== '0';
  } catch {
    return true;
  }
}

function writeRailOpen(open: boolean) {
  try {
    localStorage.setItem(RAIL_KEY, open ? '1' : '0');
  } catch {
    /* no storage: open again next time */
  }
}

/** Turns shown open; older ones fold behind one "Show earlier turns" button. */
const OPEN_TURNS = 2;

type StatusKey =
  'moved' | 'paused' | 'ended' | 'deciding' | 'planning' | 'working' | 'stopping' | 'yourTurn';

function statusOf(
  s: SessionView,
  mode: ConversationMode,
  deciding: boolean,
  working: boolean,
  stopping: boolean,
): { key: StatusKey; dot: string } {
  // The work moved on to another session: this one takes no messages, whatever its process does.
  if (s.continuedIn) return { key: 'moved', dot: '' };
  if (s.state === 'exited' && s.restorable) return { key: 'paused', dot: 'bg-muted-foreground' };
  if (s.state === 'exited') return { key: 'ended', dot: 'bg-muted-foreground' };
  if (deciding) return { key: 'deciding', dot: 'bg-primary' };
  if (working) {
    return {
      key: stopping ? 'stopping' : mode === 'plan' ? 'planning' : 'working',
      dot: 'bg-moss motion-safe:animate-pulse',
    };
  }
  return { key: 'yourTurn', dot: 'bg-moss' };
}

/** The mode picker's label: Chat (read-only), Plan first or Allow everything, the same in chats and sessions. */
export function modeLabel(t: TFunction, mode: ConversationMode): string {
  if (mode === 'plan') return t('cockpit.conversation.mode.plan');
  if (mode === 'ask') return t('cockpit.conversation.mode.chat');
  return t('cockpit.conversation.mode.acceptEdits');
}

/** Prompt versions of the messages shown (by turn), and the edit and switch actions. Null: none (a bubble, an ended chat). */
interface PromptVersionsApi {
  versions: ConversationVersions;
  working: boolean;
  /** The turn switching versions right now. */
  switching: number | null;
  onSwitch: (turn: number, version: number) => void;
  /** Resolves false when it failed (the edit box stays open). */
  onEdit: (turn: number, text: string, keepPaths: string[]) => Promise<boolean>;
}
const PromptVersionsCtx = createContext<PromptVersionsApi | null>(null);

function UserBlock({
  text: sent,
  turn,
  at,
}: {
  text: string;
  turn: number;
  at?: number | undefined;
}) {
  const { t } = useTranslation();
  const pv = useContext(PromptVersionsCtx);
  const [editing, setEditing] = useState(false);
  // What an edit that started a fresh thread told the agent first is Relay's, not the user's.
  const raw = withoutEditBrief(sent);
  // The files list and the marks' legend are for the agent: the files show as thumbnails instead.
  const { text: written, paths } = splitAttachmentPaths(raw);
  // A "Grill me" message shows what the user wrote; the interview rules are Relay's.
  const { grill, text: asked } = grillOf(written);
  const withoutLegend = splitLegend(asked);
  const { quote: quoted, body } = splitLeadingBlockquote(withoutLegend);
  const text = body;
  const lines = text.split('\n');
  const long = lines.length > USER_FOLD_LINES;
  const [open, setOpen] = useState(false);
  // The sent image open large: from its thumbnail, or from a mark's chip (its marked copy).
  const [viewing, setViewing] = useState<string | null>(null);
  const marks = useMemo(() => {
    const out = new Map<string, MentionTextMark>();
    for (const m of parseLegend(asked)) {
      const path = paths.find((p) => attachToken(sentName(p)) === m.marked);
      out.set(m.id, {
        hex: MARK_HEX[m.color],
        onOpen: path && IMAGE_EXT.test(path) ? () => setViewing(path) : undefined,
      });
    }
    return out;
  }, [asked, paths]);
  const version = pv?.versions.turns[turn - 1];
  const canEdit = !!pv?.versions.editable && !!version;
  const save = async (next: string, keepPaths: string[]) => {
    if (!pv) return false;
    // The marks' legend goes with the edit while any of its files are still sent; a grilled message stays grilled.
    const legend = keepPaths.length > 0 ? asked.slice(text.length) : '';
    const body = `${next}${legend}`;
    const ok = await pv.onEdit(turn, grill ? withGrill(body) : body, keepPaths);
    if (ok) setEditing(false);
    return ok;
  };
  if (editing && pv) {
    return (
      <div className="rounded-surface border border-emphasis/25 bg-emphasis/[0.06] px-4 py-3">
        <p className="mb-2 type-micro text-emphasis">{t('cockpit.turn.you', { n: turn })}</p>
        <EditBox
          initial={text.trimEnd()}
          paths={paths}
          working={pv.working}
          onCancel={() => setEditing(false)}
          onSave={save}
        />
      </div>
    );
  }
  return (
    <div className="group/user rounded-surface border border-emphasis/15 bg-emphasis/[0.06] px-4 py-3 text-base leading-7">
      <div className="flex items-baseline justify-between gap-2">
        <p className="flex items-center gap-2 type-micro text-emphasis">
          {t('cockpit.turn.you', { n: turn })}
          {grill && (
            <span
              className="inline-flex items-center gap-1 rounded-full border border-emphasis/20 px-1.5 py-px text-muted-foreground normal-case"
              title={t('cockpit.conversation.mode.grillHint')}
            >
              <MessagesSquare className="size-3" aria-hidden />
              {t('cockpit.conversation.mode.grill')}
            </span>
          )}
        </p>
        <Stamp at={at} />
      </div>
      {quoted && (
        <blockquote className="mb-2 border-l-2 border-emphasis/25 pl-3 text-sm text-muted-foreground">
          <UserMarkdown text={quoted} className="ck-prose ck-user ck-quoted" />
        </blockquote>
      )}
      {(text.length > 0 || !quoted) && (
        <div
          className={cn(
            'relative',
            long &&
              !open &&
              'max-h-[12rem] overflow-hidden [mask-image:linear-gradient(to_bottom,black_70%,transparent)]',
          )}
        >
          <UserMarkdown text={text} marks={marks} className="ck-prose ck-user" />
        </div>
      )}
      {long && (
        <button
          type="button"
          className="mt-1 text-xs text-muted-foreground underline-offset-4 hover:underline"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? t('chatView.fold.showLess') : t('chatView.fold.showAll', { count: lines.length })}
        </button>
      )}
      {paths.length > 0 && <SentFiles paths={paths} open={viewing} setOpen={setViewing} />}
      {pv && version && (canEdit || version.of > 1) && (
        <div className="mt-1 -mb-1 flex items-center justify-end gap-1">
          {canEdit && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              aria-label={t('cockpit.edit.edit')}
              title={t('cockpit.edit.edit')}
              className="grid size-6 place-items-center rounded-control text-muted-foreground opacity-0 group-hover/user:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:opacity-100"
            >
              <PenLine className="size-3.5" aria-hidden />
            </button>
          )}
          {version.of > 1 && (
            <VersionSwitch
              version={version.version}
              of={version.of}
              busy={pv.switching === turn}
              onSwitch={(v) => pv.onSwitch(turn, v)}
            />
          )}
        </div>
      )}
    </div>
  );
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;
/** A saved file's name as the user knew it: `user-2-shot.png` → `shot.png`. */
const sentName = (path: string) => baseName(path).replace(/^user-\d+-/, '');

/**
 * The files sent with a message: images as thumbnails that open large (with "Mark again"), other files by name. An
 * image the host no longer keeps shows its name instead.
 */
function SentFiles({
  paths,
  open,
  setOpen,
}: {
  paths: readonly string[];
  /** The file shown large (owned by the message, so its mark chips can open one too). */
  open: string | null;
  setOpen: (path: string | null) => void;
}) {
  const { t } = useTranslation();
  const sessionId = useContext(SessionIdContext);
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const src = (p: string) =>
    sessionId
      ? `/api/cockpit/sessions/${encodeURIComponent(sessionId)}/attachment?path=${encodeURIComponent(p)}`
      : null;
  const markAgain = async (p: string) => {
    const url = src(p);
    if (!url) return;
    setBusy(true);
    try {
      const blob = await (await fetch(url, { credentials: 'same-origin' })).blob();
      useMarkAgain.getState().push(new File([blob], sentName(p), { type: blob.type }));
      setOpen(null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <ul className="mt-2 flex flex-wrap gap-2" aria-label={t('cockpit.marks.sentFiles')}>
        {paths.map((p) => {
          const url = IMAGE_EXT.test(p) && !broken.has(p) ? src(p) : null;
          return (
            <li key={p}>
              {url ? (
                <button
                  type="button"
                  onClick={() => setOpen(p)}
                  title={sentName(p)}
                  aria-label={t('cockpit.marks.open', { name: sentName(p) })}
                  className="block rounded-control focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <img
                    src={url}
                    alt=""
                    loading="lazy"
                    onError={() => setBroken((b) => new Set(b).add(p))}
                    className="size-20 rounded-control border border-hairline bg-card object-cover transition-transform hover:scale-[1.03]"
                  />
                </button>
              ) : (
                <span
                  title={p}
                  className="inline-flex max-w-56 items-center gap-1.5 rounded-control border border-hairline bg-card px-2 py-1 text-xs text-muted-foreground"
                >
                  <FileText className="size-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{sentName(p)}</span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <ImagePreview
        open={open !== null}
        onOpenChange={(o) => !o && setOpen(null)}
        src={open ? src(open) : null}
        name={open ? sentName(open) : ''}
        actions={
          open && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void markAgain(open)}
            >
              {busy ? (
                <Spinner className="size-4" aria-hidden />
              ) : (
                <PenLine className="size-4" aria-hidden />
              )}
              {t('cockpit.marks.again')}
            </Button>
          )
        }
      />
    </>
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

function ToolsLine({ tools, at }: { tools: DocTool[]; at?: number | undefined }) {
  const running = tools.some((t) => t.state === 'running');
  const failed = tools.filter((t) => t.state === 'error').length;
  return (
    <details className="group text-sm text-muted-foreground">
      <summary className="inline-flex max-w-full cursor-pointer list-none flex-wrap items-center gap-x-2.5 gap-y-1 rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&::-webkit-details-marker]:hidden">
        <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-dashed border-border px-3 py-1 hover:border-foreground/30 hover:text-foreground">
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
        </span>
        <Stamp at={at} />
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

type AskAnswer = {
  allow: boolean;
  message?: string;
  remember?: boolean;
  execModel?: boolean;
  discuss?: boolean;
  dismiss?: boolean;
  answers?: Record<string, string>;
};

/** The session's workspace, for the `@` list and the images of an ask card's free-text step. */
const AskWorkspace = createContext<string | null>(null);
/** The session's id: a question card's half-filled answer is kept under it (`askDraft.ts`). */
const AskSession = createContext<string | null>(null);
/** The session's labelled Figma nodes: `@figma:` suggests them in every box of the chat. */
const SessionFigma = createContext<readonly MentionFigma[]>([]);
/** The session's labelled Notion docs: `@notion:` suggests them in every box of the chat. */
const SessionNotion = createContext<readonly MentionNotion[]>([]);

/**
 * Every MR of the workspace's repo (open, merged, closed): `!` suggests them in every box of the chat. Undefined when
 * the workspace is not tied to a registered repo.
 */
const SessionMrs = createContext<{ list: readonly MentionMr[] | undefined; loading: boolean }>({
  list: undefined,
  loading: false,
});

/** `@` sources of an ask card's box: the workspace's files plus the session's Figma labels and repo MRs. */
function useAskMention(wsId: string | null) {
  const ws = useWsMention(wsId);
  const figma = useContext(SessionFigma);
  const notion = useContext(SessionNotion);
  const mrs = useContext(SessionMrs);
  const lookup = useContext(MrMentionContext);
  return useMemo(
    () => ({
      ...ws,
      figma,
      notion,
      mrs: mrs.list,
      mrsLoading: mrs.loading,
      mrLookup: lookup ?? undefined,
    }),
    [ws, figma, notion, mrs, lookup],
  );
}

/**
 * A free-text step inside an ask card: "Propose Changes" and "Chat about this". Back returns to the choices. Takes `@`
 * file mentions and images (saved in the workspace; their paths go with the message), like Test Bench findings.
 */
function NoteForm({
  label,
  send,
  onSend,
  onBack,
  initial = '',
  onChange,
}: {
  label: string;
  send: string;
  onSend: (note: string) => void;
  onBack: () => void;
  /** Text typed earlier (a kept draft). */
  initial?: string;
  /** Every change of the text, so the caller can keep it. */
  onChange?: (note: string) => void;
}) {
  const { t } = useTranslation();
  const wsId = useContext(AskWorkspace);
  const [note, setNoteState] = useState(initial);
  const setNote = (v: string) => {
    setNoteState(v);
    onChange?.(v);
  };
  const [busy, setBusy] = useState(false);
  const field = useRef<RichFieldHandle>(null);
  const mention = useAskMention(wsId);
  const attach = useImageAttach({ disabled: busy || !wsId, anyFile: true });
  const go = async () => {
    if (!note.trim() || busy) return;
    if (attach.files.length === 0 || !wsId) return onSend(note);
    setBusy(true);
    try {
      const { paths } = await saveWsAttachments(wsId, await toAttachments(attach.files));
      onSend(withAttachmentPaths(note, paths));
    } catch (e) {
      attach.setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className="relative grid gap-2"
      onPaste={wsId ? attach.onPaste : undefined}
      {...attach.bind}
    >
      <DropOverlay
        drag={attach.drag}
        title={t('shell.dropzone.attach')}
        hint={t('shell.upload.anyFilesHint', { count: attach.max })}
      />
      <div className="flex items-start gap-1">
        <RichBox
          ref={field}
          autoFocus
          value={note}
          onChange={setNote}
          onSubmit={() => {
            if (note.trim()) void go();
          }}
          placeholder={label}
          ariaLabel={label}
          className="min-h-24 text-base leading-7"
          mention={{ ...mention, attached: attachedTokens(attach.files) }}
        />
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 px-1.5"
          aria-label={t('mention.button')}
          title={t('mention.buttonHint')}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => field.current?.mention()}
        >
          <AtSign className="size-3.5" aria-hidden />
        </Button>
      </div>
      {wsId && <ImageStrip attach={attach} disabled={busy} />}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!note.trim() || busy} onClick={() => void go()}>
          {busy && <Spinner className="size-4" aria-hidden />}
          {send}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={onBack}>
          {t('cockpit.ask.back')}
        </Button>
      </div>
    </div>
  );
}

function PlanActions({
  askId,
  answer,
  exec,
}: {
  askId: string;
  answer: (a: AskAnswer) => void;
  exec?: { model: string; effort: string | null } | null;
}) {
  const { t } = useTranslation();
  const [step, setStep] = useState<'choose' | 'revise' | 'discuss'>('choose');
  const sessionId = useContext(SessionIdContext);
  const usage = useSessionContextUsage();
  const pct = contextPct(usage);
  const split = useSplitSession(sessionId ?? '');
  const navigate = useNavigate();
  // A planning conversation that filled much of the context: running the plan in a new session leads.
  const splitFirst = pct !== null && pct >= CONTEXT_SPLIT_PCT;
  const runElsewhere = () =>
    split.mutate(
      { reason: 'plan', askId, ...(exec ? { execModel: true } : {}) },
      { onSuccess: (next) => void navigate(sessionHref(next)) },
    );
  if (step === 'revise') {
    return (
      <NoteForm
        label={t('cockpit.ask.reviseLabel')}
        send={t('cockpit.ask.sendChanges')}
        onSend={(message) => answer({ allow: false, message })}
        onBack={() => setStep('choose')}
      />
    );
  }
  if (step === 'discuss') {
    return (
      <NoteForm
        label={t('cockpit.ask.discussPlanLabel')}
        send={t('cockpit.ask.sendMessage')}
        onSend={(message) => answer({ allow: false, discuss: true, message })}
        onBack={() => setStep('choose')}
      />
    );
  }
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        {exec ? (
          <>
            <Button onClick={() => answer({ allow: true, execModel: true })}>
              <Check className="size-4" aria-hidden />{' '}
              {t('cockpit.ask.approveOn', {
                model: `${agentModelLabel(exec.model)}${exec.effort ? ` (${exec.effort})` : ''}`,
              })}
            </Button>
            <Button variant="outline" onClick={() => answer({ allow: true, execModel: false })}>
              <Check className="size-4" aria-hidden /> {t('cockpit.ask.approveKeep')}
            </Button>
          </>
        ) : (
          <Button onClick={() => answer({ allow: true })}>
            <Check className="size-4" aria-hidden /> {t('cockpit.ask.approve')}
          </Button>
        )}
        <Button variant="outline" onClick={() => setStep('revise')}>
          {t('cockpit.ask.proposeChanges')}
        </Button>
        <Button variant="outline" onClick={() => setStep('discuss')}>
          <MessageCircle className="size-4" aria-hidden /> {t('cockpit.ask.discussPlan')}
        </Button>
        <Button variant="ghost" onClick={() => answer({ allow: false })}>
          {t('cockpit.ask.reject')}
        </Button>
      </div>
      {sessionId && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={splitFirst ? 'default' : 'outline'}
            disabled={split.isPending}
            onClick={runElsewhere}
          >
            {split.isPending ? (
              <Spinner className="size-4" aria-hidden />
            ) : (
              <SquareArrowOutUpRight className="size-4" aria-hidden />
            )}{' '}
            {t('cockpit.split.approveNew')}
          </Button>
          <span className="text-xs text-muted-foreground">
            {splitFirst
              ? t('cockpit.split.approveNewHintFull', { pct })
              : t('cockpit.split.approveNewHint')}
          </span>
        </div>
      )}
      {split.error && (
        <div
          role="alert"
          className="grid gap-2 rounded-surface border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm"
        >
          <p className="font-medium text-destructive">{t('cockpit.split.failed')}</p>
          <p className="text-xs text-muted-foreground">{describeError(split.error)}</p>
          <p className="text-xs text-muted-foreground">{t('cockpit.split.failedHint')}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={split.isPending} onClick={runElsewhere}>
              <RotateCcw className="size-4" aria-hidden /> {t('cockpit.split.retry')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => answer(exec ? { allow: true, execModel: true } : { allow: true })}
            >
              <Check className="size-4" aria-hidden /> {t('cockpit.split.approveHere')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setStep('discuss')}>
              <MessageCircle className="size-4" aria-hidden /> {t('cockpit.ask.discussPlan')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => split.reset()}>
              {t('cockpit.split.dismiss')}
            </Button>
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t('cockpit.ask.planHint')}</p>
    </div>
  );
}

/**
 * A question's own answer ("Other"): `@` file and branch mentions, and images (pasted, dropped or picked) saved in the
 * workspace when the answer is sent. Enter sends (once the `@` list is closed); Shift+Enter makes a new line.
 */
function OtherAnswer({
  question,
  value,
  onValueChange,
  onSend,
  busy,
  register,
}: {
  question: string;
  value: string;
  onValueChange: (v: string) => void;
  onSend: () => void;
  busy: boolean;
  /** Hands the images up, so the card can save them when the answers go out. */
  register: (attach: ImageAttach | null) => void;
}) {
  const { t } = useTranslation();
  const wsId = useContext(AskWorkspace);
  const field = useRef<RichFieldHandle>(null);
  const mention = useAskMention(wsId);
  const attach = useImageAttach({ disabled: busy || !wsId, anyFile: true });
  useEffect(() => {
    register(attach);
  });
  useEffect(() => () => register(null), [register]);
  return (
    <div
      className="relative grid gap-2"
      onPaste={wsId ? attach.onPaste : undefined}
      {...(wsId ? attach.bind : {})}
    >
      {wsId && (
        <DropOverlay
          drag={attach.drag}
          title={t('shell.dropzone.attach')}
          hint={t('shell.upload.anyFilesHint', { count: attach.max })}
        />
      )}
      <div className="flex items-start gap-1">
        <RichBox
          ref={field}
          autoFocus
          value={value}
          onChange={onValueChange}
          onSubmit={onSend}
          enterSubmits
          disabled={busy}
          placeholder={t('cockpit.ask.otherPlaceholder')}
          ariaLabel={t('cockpit.ask.otherLabel', { question })}
          className="min-h-14"
          mention={{ ...mention, attached: attachedTokens(attach.files) }}
        />
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 px-1.5"
          aria-label={t('mention.button')}
          title={t('mention.buttonHint')}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => field.current?.mention()}
        >
          <AtSign className="size-3.5" aria-hidden />
        </Button>
      </div>
      {wsId && <ImageStrip attach={attach} disabled={busy} />}
    </div>
  );
}

/** The "Other" choice a question always offers next to the agent's options. */
const OTHER = '\u0000other';

type AskQuestionItem = DocAsk['questions'][number];

function QuestionActions({ ask, answer }: { ask: DocAsk; answer: (a: AskAnswer) => void }) {
  const { t } = useTranslation();
  const sessionId = useContext(AskSession);
  // A half-filled answer survives switching chats and reloading.
  const [saved] = useState(() => (sessionId ? readAskDraft(sessionId, ask.id) : null));
  const [picked, setPicked] = useState<Record<string, string[]>>(saved?.picked ?? {});
  const [other, setOther] = useState<Record<string, string>>(saved?.other ?? {});
  const [discussing, setDiscussing] = useState(saved?.discuss != null);
  const [discussText, setDiscussText] = useState(saved?.discuss ?? '');
  const [busy, setBusy] = useState(false);
  const wsId = useContext(AskWorkspace);
  useEffect(() => {
    if (!sessionId) return;
    writeAskDraft(sessionId, ask.id, {
      picked,
      other,
      discuss: discussing ? discussText : null,
    });
  }, [sessionId, ask.id, picked, other, discussing, discussText]);
  // Each "Other" field's images, by question.
  const images = useRef<Record<string, ImageAttach | null>>({});
  const registers = useRef<Record<string, (a: ImageAttach | null) => void>>({});
  const registerFor = (q: string) =>
    (registers.current[q] ??= (a) => {
      images.current[q] = a;
    });
  const toggle = (q: string, label: string, multi: boolean) =>
    setPicked((prev) => {
      const cur = prev[q] ?? [];
      if (!multi) return { ...prev, [q]: [label] };
      return {
        ...prev,
        [q]: cur.includes(label) ? cur.filter((l) => l !== label) : [...cur, label],
      };
    });
  const valueOf = (q: string) =>
    (picked[q] ?? [])
      .map((l) => (l === OTHER ? (other[q] ?? '').trim() : l))
      .filter(Boolean)
      .join(', ');
  const complete = ask.questions.every((q) => {
    const p = picked[q.question] ?? [];
    return p.length > 0 && (!p.includes(OTHER) || !!other[q.question]?.trim());
  });
  // Every question has the agent's suggested answer: one click takes them all.
  const recommended = ask.questions.every((q) => q.options.some((o) => o.recommended));
  const recommendedFor = (q: AskQuestionItem) =>
    q.options
      .filter((o) => o.recommended)
      .slice(0, q.multiSelect ? undefined : 1)
      .map((o) => o.label);
  // The picks equal the suggestion exactly; an "Other" answer never does.
  const matches = (q: AskQuestionItem) => {
    const p = picked[q.question] ?? [];
    const rec = recommendedFor(q);
    return p.length === rec.length && rec.every((l) => p.includes(l));
  };
  // Questions the user already answered their own way: accepting all would overwrite them.
  const changed = ask.questions.filter((q) => (picked[q.question]?.length ?? 0) > 0 && !matches(q));
  // Every answer already is the suggestion: one click sends exactly that.
  const allMatch = recommended && complete && ask.questions.every(matches);
  const { confirm, confirmDialog } = useConfirm();
  const acceptAll = () =>
    answer({
      allow: true,
      answers: Object.fromEntries(
        ask.questions.map((q) => [q.question, recommendedFor(q).join(', ')]),
      ),
    });
  const clip = (s: string) => (s.length > 80 ? `${s.slice(0, 79).trimEnd()}…` : s);
  const onAcceptAll = async () => {
    if (changed.length === 0) return acceptAll();
    const ok = await confirm({
      title: t('cockpit.ask.acceptAllConfirmTitle'),
      description: (
        <span className="grid gap-2">
          <span>{t('cockpit.ask.acceptAllConfirmBody', { count: changed.length })}</span>
          {changed.map((q) => (
            <span key={q.question} className="grid gap-0.5">
              <span className="font-medium text-foreground">{clip(q.question)}</span>
              <span>
                {clip(valueOf(q.question) || t('cockpit.ask.emptyAnswer'))} →{' '}
                <span className="text-foreground">{clip(recommendedFor(q).join(', '))}</span>
              </span>
            </span>
          ))}
        </span>
      ),
      confirmLabel: t('cockpit.ask.acceptAllConfirm'),
    });
    if (ok) acceptAll();
  };
  const send = async () => {
    if (!complete || busy) return;
    const answers = Object.fromEntries(ask.questions.map((q) => [q.question, valueOf(q.question)]));
    const withImages = ask.questions.filter(
      (q) =>
        picked[q.question]?.includes(OTHER) && (images.current[q.question]?.files.length ?? 0) > 0,
    );
    if (withImages.length === 0 || !wsId) return answer({ allow: true, answers });
    setBusy(true);
    try {
      for (const q of withImages) {
        const attach = images.current[q.question]!;
        try {
          const { paths } = await saveWsAttachments(wsId, await toAttachments(attach.files));
          // The paths ride with the typed answer, after the picked options.
          answers[q.question] = withAttachmentPaths(answers[q.question] ?? '', paths);
        } catch (e) {
          attach.setError(describeError(e));
          return;
        }
      }
      answer({ allow: true, answers });
    } finally {
      setBusy(false);
    }
  };
  if (discussing) {
    return (
      <NoteForm
        label={t('cockpit.ask.discussLabel')}
        send={t('cockpit.ask.sendMessage')}
        onSend={(message) => answer({ allow: false, discuss: true, message })}
        onBack={() => setDiscussing(false)}
        initial={discussText}
        onChange={setDiscussText}
      />
    );
  }
  return (
    <div className="grid gap-4">
      {ask.questions.map((q) => {
        const otherOn = picked[q.question]?.includes(OTHER) ?? false;
        const rowClass = cn('pick-wrap', q.multiSelect && 'pick-multi');
        return (
          <fieldset key={q.question} className="grid gap-2">
            <legend className="mb-1 text-base leading-6">{q.question}</legend>
            {q.options.map((o, n) => (
              <PickRow
                key={o.label}
                size="sm"
                selected={picked[q.question]?.includes(o.label) ?? false}
                onSelect={() => toggle(q.question, o.label, q.multiSelect)}
                title={`${n + 1}. ${o.label}`}
                meta={o.description || null}
                className={rowClass}
                pickedLabel=""
              />
            ))}
            <PickRow
              size="sm"
              selected={otherOn}
              onSelect={() => toggle(q.question, OTHER, q.multiSelect)}
              title={t('cockpit.ask.other')}
              meta={t('cockpit.ask.otherHint')}
              className={rowClass}
              pickedLabel=""
            />
            {otherOn && (
              <OtherAnswer
                question={q.question}
                value={other[q.question] ?? ''}
                onValueChange={(v) => setOther((prev) => ({ ...prev, [q.question]: v }))}
                onSend={() => void send()}
                busy={busy}
                register={registerFor(q.question)}
              />
            )}
          </fieldset>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!complete || busy} onClick={() => void send()}>
          {busy && <Spinner className="size-4" aria-hidden />}
          {t('cockpit.ask.sendAnswer')}
        </Button>
        {recommended && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void onAcceptAll()}
            className={cn(allMatch && 'accept-aura')}
            title={allMatch ? t('cockpit.ask.acceptAllMatchHint') : undefined}
          >
            <CheckCheck className="size-4" aria-hidden /> {t('cockpit.ask.acceptAll')}
          </Button>
        )}
        {confirmDialog}
        <Button variant="outline" onClick={() => setDiscussing(true)}>
          <MessageCircle className="size-4" aria-hidden /> {t('cockpit.ask.discuss')}
        </Button>
        {ask.tool === 'relay-questions' && (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => answer({ allow: false, dismiss: true })}
            title={t('cockpit.ask.dismissHint')}
          >
            {t('cockpit.ask.dismiss')}
          </Button>
        )}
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
  const sessionId = useContext(AskSession);
  // Answered or closed: its kept draft is no longer needed.
  useEffect(() => {
    if (ask.outcome && sessionId) clearAskDraft(sessionId, ask.id);
  }, [ask.outcome, ask.id, sessionId]);
  if (ask.outcome) {
    return (
      <div className="grid gap-2">
        {ask.plan && <Markdown source={ask.plan} className="ck-prose" />}
        <p className="flex flex-wrap items-baseline gap-x-2.5 text-sm text-muted-foreground">
          <span>
            {ask.ask === 'permission' ? `${ask.summary}: ` : ''}
            {t(`cockpit.ask.done.${ask.outcome}`)}
          </span>
          <Stamp at={ask.at} />
        </p>
        {ask.ask === 'question' && ask.answers && <AnsweredList ask={ask} />}
      </div>
    );
  }
  const answer = (a: AskAnswer) => onCommand({ type: 'answer', id: ask.id, ...a });
  return (
    <section
      className="grid gap-3 rounded-surface border border-emphasis/35 bg-emphasis/[0.07] p-4 shadow-rest"
      aria-label={ask.summary}
    >
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0 text-sm font-semibold text-emphasis">{ask.summary}</p>
        <Stamp at={ask.at} className="shrink-0" />
      </div>
      {paused && <p className="text-xs text-muted-foreground">{t('cockpit.ask.staleHint')}</p>}
      {ask.plan && <Markdown source={ask.plan} className="ck-prose" />}
      {ask.detail && (
        <pre className="overflow-x-auto rounded-lg bg-muted p-2.5 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
          {ask.detail}
        </pre>
      )}
      {ask.ask === 'plan' && <PlanActions askId={ask.id} answer={answer} exec={ask.exec} />}
      {ask.ask === 'question' && <QuestionActions ask={ask} answer={answer} />}
      {ask.ask === 'permission' && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => answer({ allow: true })}>{t('cockpit.ask.allow')}</Button>
          {ask.canRemember && (
            <Button variant="outline" onClick={() => answer({ allow: true, remember: true })}>
              {t('cockpit.ask.allowSession')}
            </Button>
          )}
          <Button variant="ghost" onClick={() => answer({ allow: false })}>
            {t('cockpit.ask.deny')}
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
      return mode ? (
        <ExportRequestChip mode={mode} />
      ) : (
        <UserBlock text={item.text} turn={turn} at={item.at} />
      );
    }
    case 'text':
      return <TextBlock text={item.text} turn={turn} at={item.at} by={item.by} />;
    case 'tools':
      return <ToolsLine tools={item.tools} at={item.at} />;
    case 'ask':
      return <AskCard ask={item.ask} paused={paused} onCommand={onCommand} />;
    case 'fallback':
      return <FallbackNote item={item} />;
    case 'limit':
      return <LimitMarker e={item.limit} />;
    case 'handoff':
      return <HandoffMarker e={item.handoff} />;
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
          <span className="min-w-0 flex-1">{item.text}</span>
          <Stamp at={item.at} className="mt-0.5 shrink-0" />
        </p>
      );
  }
}

/** An agent reply; a thread fix's draft replies (its ` ```relay-replies ` block) become a card to edit and send. */
function TextBlock({
  text,
  turn,
  at,
  by,
}: {
  text: string;
  turn: number;
  at?: number | undefined;
  /** Set on a turn's last reply once the turn ended: who wrote it. */
  by?: DocReplyBy | undefined;
}) {
  const { drafts, rest } = useMemo(() => {
    const replies = parseThreadReplies(text);
    // A ` ```relay-questions ` block shows as its question card, a ` ```relay-tasks ` block as the header's task chip,
    // a ` ```relay-actions ` block as buttons in the actions box.
    const shown = parseRelayActions(
      parseRelayTasks(parseRelayQuestions(replies.rest).rest).rest,
    ).rest;
    return { drafts: replies.drafts, rest: shown };
  }, [text]);
  return (
    <div className="grid gap-2" data-cockpit-quote="text" data-cockpit-turn={turn}>
      <Markdown source={rest} className="ck-prose" />
      <ThreadReplies drafts={drafts} />
      {by ? <ReplyBy by={by} /> : <Stamp at={at} />}
    </div>
  );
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
        <Stamp at={item.at} className="ml-2" />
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

/** Puts text in a session's composer for when it opens (a first message that could not be sent). */
export const keepDraft = (sessionId: string, text: string): void =>
  writeDraft(`cockpit-draft:${sessionId}`, text);

export function Editor({
  sessionId,
  workspaceId,
  placeholder,
  size,
  onSend,
  capsule = false,
  figmaPrompt,
  notionDocs: notionOn = false,
  tools,
  stop,
  suggest,
  pendingQuote = null,
  onClearQuote,
  modeChip = false,
}: {
  /** Show the mode chip in the button row (where no mode toggle is on screen). */
  modeChip?: boolean;
  sessionId: string;
  /** The session's checkout: its files are what `@` suggests (plus folders on this computer). */
  workspaceId: string | null;
  placeholder: string;
  /** Small while a decision waits above it, so the decision stays the one thing to look at. */
  size: 'small' | 'normal' | 'large';
  /** The Focus layout: a rounder capsule that floats over the chat. */
  capsule?: boolean;
  /** Resolves true once the message (and its files) reached the agent. `pick`: the mode a `/plan …` word asked for. */
  onSend: (
    text: string,
    files: readonly AttachFile[],
    notionDocs?: readonly NotionDocLink[],
    pick?: ComposerMode,
  ) => Promise<boolean>;
  /** A Claude session: a pasted Figma link offers to let the agent edit that file. */
  figmaPrompt?: { working: boolean } | undefined;
  /** An agent chat: Notion docs can be attached (searched, or a pasted link) and go with the message. */
  notionDocs?: boolean;
  /** Extra controls at the start of the button row (the new chat's mode). */
  tools?: ReactNode;
  /** The agent is on a turn: with nothing typed, Send becomes Stop. */
  stop?: { stopping: boolean; onStop: () => void } | undefined;
  /** Suggestions over the box from the draft: switch mode, continue fresh, attach a long paste, bring MR threads. */
  suggest?: ComposerSuggestProps | undefined;
  pendingQuote?: PendingCockpitQuote | null;
  onClearQuote?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const key = `cockpit-draft:${sessionId}`;
  const [text, setText] = useState(() => {
    // A quote sent from the Reader goes under what was already typed. Written back at once, so a second run of this
    // initializer (Strict Mode) reads the same result.
    const saved = readDraft(key);
    const pending = takePendingDraft();
    if (!pending) return saved;
    const next = saved ? `${saved}\n\n${pending}` : pending;
    writeDraft(key, next);
    return next;
  });
  const [files, setFiles] = useState<AttachFile[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  /** The last long paste, while it is still in the draft. */
  const [longPaste, setLongPaste] = useState<string | null>(null);
  const pasteStill = !!longPaste && text.includes(longPaste);
  const pasteLines = pasteStill ? longPaste.split('\n').length : 0;
  // A long table is offered as a .csv; anything else long as a .txt.
  const pasteRows = pasteStill ? bigTableRows(longPaste) : 0;
  const pastedLines = pasteRows > 0 ? Math.max(pasteLines, ATTACH_MIN_LINES) : pasteLines;
  const attachPaste = () => {
    if (!longPaste) return;
    change(text.replace(longPaste, '').trim());
    const csv = pasteRows > 0 ? tableAsCsv(longPaste) : null;
    add([
      csv
        ? new File([csv], `pasted-table-${pasteRows}-rows.csv`, { type: 'text/csv' })
        : new File([longPaste], `pasted-${pasteLines}-lines.txt`, { type: 'text/plain' }),
    ]);
    setLongPaste(null);
  };
  const [sending, setSending] = useState(false);
  const touch = useCoarsePointer();
  const field = useRef<RichFieldHandle>(null);
  const picker = useRef<HTMLInputElement>(null);
  // The workspace tree loads on the first `@`, not with the chat.
  const [wantTree, setWantTree] = useState(false);
  const tree = useWsTree(wantTree ? workspaceId : null);
  const activateTree = useCallback(() => setWantTree(true), []);
  const figma = useContext(SessionFigma);
  const sessionNotion = useContext(SessionNotion);
  // Notion docs that go with the next message, and the search over the box.
  const [notionRows, setNotionRows] = useState<NotionRow[]>([]);
  const [notionPicking, setNotionPicking] = useState(false);
  const [notionProblem] = useNotionProblems([notionRows]);
  const notion = useMemo(
    () => [
      ...sessionNotion,
      ...notionMentionsOf(notionRows).filter(
        (m) => !sessionNotion.some((k) => k.label === m.label),
      ),
    ],
    [sessionNotion, notionRows],
  );
  const sessionMrs = useContext(SessionMrs);
  const invitees = usePeopleMention();
  // Files attached to this message can be mentioned by name, and so can each mark drawn on them.
  const attached = useMemo(() => [...attachedTokens(files), ...markTokens(files)], [files]);
  const markColors = useMemo(() => markHexes(files), [files]);
  const richMarks = useMemo(
    () => new Map([...markColors].map(([name, hex]) => [name, { hex }] as const)),
    [markColors],
  );
  // The attached image open large (where it is marked).
  const [previewing, setPreviewing] = useState<string | null>(null);
  const previewFile = files.find((f) => f.id === previewing) ?? null;
  const setMarks = (id: string, marks: Mark[]) =>
    setFiles((cur) => cur.map((f) => (f.id === id ? { ...f, marks } : f)));
  const sessionMention = useSessionMention(wantTree, sessionId);
  const mention = {
    ...sessionMention,
    attached,
    figma,
    notion,
    people: invitees.people,
    onQuery: invitees.onQuery,
    mrs: sessionMrs.list,
    mrsLoading: sessionMrs.loading,
    repo: tree.data?.paths,
    repoLabel: t('mention.sections.workspace'),
    repoTruncated: tree.data?.truncated,
    local: true,
    loading: tree.isLoading && wantTree && !!workspaceId,
    onActivate: activateTree,
  };
  useRevokeOnUnmount(files);
  const change = (v: string) => {
    setText(v);
    writeDraft(key, v);
  };
  const add = (list: Iterable<File>) => {
    const r = addFiles(files, list);
    setFileError(r.error);
    setFiles(r.files);
  };
  // A new chat whose first message failed: its files and marks come back here (the text comes as the draft).
  useEffect(() => {
    const back = useDraftHandoff.getState().takeFiles(sessionId);
    if (back.length === 0) return;
    const r = addFiles(
      [],
      back.map((b) => b.file),
    );
    setFiles(r.files.map((f, n) => ({ ...f, marks: back[n]?.marks })));
    // Only on opening the chat.
  }, [sessionId]);
  // A suggested reply Shift-clicked to edit first lands here, under what was already typed.
  const actionDraft = useActionDraft((s) => s.pending);
  useEffect(() => {
    if (actionDraft?.sessionId !== sessionId) return;
    const add = useActionDraft.getState().take(sessionId);
    if (!add) return;
    setText((cur) => {
      const next = cur.trim() ? `${cur}\n\n${add}` : add;
      writeDraft(key, next);
      return next;
    });
    requestAnimationFrame(() => field.current?.focus());
  }, [actionDraft, sessionId, key]);
  // "Mark again" on an image already sent puts a copy here.
  const again = useMarkAgain((s) => s.pending);
  useEffect(() => {
    if (!again) return;
    useMarkAgain.getState().take();
    const r = addFiles(files, [again]);
    setFileError(r.error);
    setFiles(r.files);
    const added = r.files.at(-1);
    if (added && added.file === again) setPreviewing(added.id);
    // Only a new image counts, not every change of the files.
    // `files` is read as it is when the image arrives.
  }, [again]);
  // A long paste (a log, a stack trace, a big table) can go in a file instead: the suggestion offers it.
  const onPasted = (md: string) => {
    if (md.split('\n').length >= ATTACH_MIN_LINES || bigTableRows(md) > 0) setLongPaste(md);
  };
  const dz = useDropzone({ maxFiles: ATTACH_FILES_MAX - files.length }, add, setFileError);
  // The `/` list: a lone `/partial` at the start offers the mode words. Esc closes it for the text as it stands.
  const [slashOff, setSlashOff] = useState<string | null>(null);
  const [slashAt, setSlashAt] = useState(0);
  const slashWords = suggest && slashOff !== text ? slashMatches(text) : null;
  const slashListId = useId();
  const slashActive = slashWords ? Math.min(slashAt, slashWords.length - 1) : 0;
  const pickSlash = (w: ModeWord) => {
    setSlashAt(0);
    change(`/${w} `);
  };
  const onFieldKey = (e: KeyboardEvent) =>
    !!slashWords &&
    slashKeys(
      e,
      slashWords.length,
      slashActive,
      setSlashAt,
      (i) => pickSlash(slashWords[i]!),
      () => setSlashOff(text),
    );
  const canSend =
    !sending &&
    !notionProblem &&
    (!!text.trim() ||
      files.length > 0 ||
      notionRows.length > 0 ||
      (!!pendingQuote && !!pendingQuote.text.trim()));
  const submit = () => {
    if (!canSend) return;
    // Each marked image also sends its marked copy: both count toward the limit.
    if (!fitsLimit(files)) {
      setFileError(t('cockpit.marks.tooMany', { count: ATTACH_FILES_MAX }));
      return;
    }
    // `/plan fix x`: the word picks the mode, the rest is the message. A bare word with nothing else only switches.
    const cmd = suggest ? parseModeCommand(text) : null;
    if (cmd && !cmd.rest && files.length === 0 && notionRows.length === 0 && !pendingQuote) {
      suggest?.onMode(cmd.mode);
      change('');
      return;
    }
    // JSON goes minified: the agent reads the same data in fewer tokens (the chat shows it tidy again).
    const typed = minifyJsonBlocks(text.trim());
    const body = cmd ? minifyJsonBlocks(cmd.rest) : typed;
    const pick = cmd?.mode;
    const message = pendingQuote
      ? formatQuoteMessage(pendingQuote.text, body)
      : body || 'See the attached files.';
    const sent = files;
    const docs = notionLinksOf(notionRows);
    change('');
    setLongPaste(null);
    useDismissedSuggestions.getState().clear(sessionId);
    const clearQuote = () => onClearQuote?.();
    if (sent.length === 0 && docs.length === 0) {
      // A failed send gives the text back, unless something new was typed meanwhile.
      void onSend(message, sent, undefined, pick).then((ok) => {
        if (ok) {
          clearQuote();
          return;
        }
        setText((cur) => {
          if (cur) return cur;
          writeDraft(key, typed);
          return typed;
        });
      });
      return;
    }
    // Files and Notion docs stay on screen until they reached the agent, so a failed send can be retried.
    setSending(true);
    setNotionPicking(false);
    void onSend(message, sent, docs, pick).then((ok) => {
      setSending(false);
      if (!ok) {
        if (typed || pendingQuote) change(typed);
        return;
      }
      clearQuote();
      setNotionRows([]);
      revokePreviews(sent);
      setFiles((cur) => cur.filter((f) => !sent.includes(f)));
      setFileError(null);
    });
  };
  // With a chat on screen the box is one line with its buttons beside it; an empty session keeps the big page.
  const inline = size !== 'large';
  const sendHint = t('cockpit.composer.toSend', { keys: IS_MAC ? '⌘↵' : 'Ctrl+Enter' });
  return (
    <div
      className={cn(
        // Compacts by its own width, not the screen's: the AI bubble is narrow on a wide screen.
        '@container/composer relative border bg-popover transition-shadow focus-within:shadow-lift focus-within:ring-1 focus-within:ring-ring/40',
        capsule
          ? 'rounded-3xl shadow-lift focus-within:shadow-float'
          : 'rounded-surface shadow-rest',
      )}
      {...dz.bind}
    >
      <DropOverlay
        drag={dz.drag}
        title={t('shell.dropzone.attach')}
        hint={t('shell.upload.filesHint', { count: ATTACH_FILES_MAX })}
      />
      {figmaPrompt && (
        <FigmaLinkPrompt sessionId={sessionId} text={text} working={figmaPrompt.working} />
      )}
      {notionOn && (
        <ChatNotionDocs
          text={text}
          rows={notionRows}
          onChange={setNotionRows}
          picking={notionPicking}
          onClosePicker={() => setNotionPicking(false)}
          disabled={sending}
          known={sessionNotion.map((k) => k.label)}
        />
      )}
      {suggest && !sending && (
        <ComposerSuggestion
          {...suggest}
          draftKey={sessionId}
          text={text}
          pastedLines={pastedLines}
          pastedTableRows={pasteRows}
          onAttachPaste={attachPaste}
          onAttachFile={(f) => add([f])}
        />
      )}
      {pendingQuote && (
        <div className="flex items-start gap-2 border-b border-hairline px-4 py-2.5">
          <MessageSquareQuote
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            aria-hidden
          />
          <div className="min-w-0 flex-1">
            <p className="type-micro text-muted-foreground">
              {t('cockpit.composer.quote.previewLabel')}
              <span className="text-muted-foreground/80">
                {' · '}
                {t('cockpit.composer.quote.fromTurn', { n: pendingQuote.turn })}
              </span>
            </p>
            <p className="mt-1 text-sm leading-relaxed break-words text-foreground/90">
              {quotePreviewBody(pendingQuote.text)}
            </p>
          </div>
          {onClearQuote && (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-7 shrink-0 rounded-full"
              aria-label={t('cockpit.composer.quote.remove')}
              title={t('cockpit.composer.quote.remove')}
              onClick={onClearQuote}
            >
              <X className="size-4" aria-hidden />
            </Button>
          )}
        </div>
      )}
      {files.length > 0 && (
        <div className="px-4 pt-3">
          <AttachmentList
            files={files}
            onRemove={(id) => setFiles((cur) => removeFile(cur, id))}
            onPreview={sending ? undefined : setPreviewing}
            disabled={sending}
          />
        </div>
      )}
      <ImagePreview
        open={!!previewFile}
        onOpenChange={(o) => !o && setPreviewing(null)}
        src={previewFile?.preview ?? null}
        name={previewFile?.file.name || t('shell.upload.pastedImage')}
        marking={
          previewFile
            ? {
                marks: previewFile.marks ?? [],
                onChange: (marks) => setMarks(previewFile.id, marks),
                nextId: (c) => nextMarkId(allMarks(files), c, t(`cockpit.marks.color.${c}`)),
              }
            : undefined
        }
      />
      <div className={cn(inline ? 'flex items-end gap-1 pr-2' : 'grid')}>
        <div className={cn('relative', inline && 'min-w-0 flex-1')}>
          {slashWords && (
            <SlashModeList
              listId={slashListId}
              words={slashWords}
              active={slashActive}
              onHover={setSlashAt}
              onPick={pickSlash}
            />
          )}
          <RichField
            ref={field}
            dataTour="composer"
            value={text}
            onChange={change}
            mention={mention}
            marks={richMarks}
            onSubmit={submit}
            onFiles={add}
            onPasted={onPasted}
            onKeyDown={onFieldKey}
            onCycleMode={suggest ? () => suggest.onMode(nextMode(suggest.mode)) : undefined}
            placeholder={placeholder}
            ariaLabel={t('cockpit.composer.label')}
            className={cn(
              'overflow-y-auto px-4 text-base leading-7 [scrollbar-width:thin]',
              inline ? 'max-h-[30dvh] py-2.5' : 'max-h-[40dvh] pt-3.5 pb-1',
              size === 'large' && 'min-h-[8.75rem]',
            )}
          />
        </div>
        <div className={cn('flex items-center gap-1', inline ? 'pb-1.5' : 'gap-2 px-2.5 pb-2.5')}>
          {modeChip && suggest && <ModeChip mode={suggest.mode} onChange={suggest.onMode} />}
          {tools}
          {!inline && !touch && !tools && (
            <span className="pl-1.5 text-xs text-muted-foreground">{sendHint}</span>
          )}
          {fileError && <span className="text-xs text-destructive">{fileError}</span>}
          {!inline && <span className="ml-auto" />}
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
          {notionOn && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="rounded-xl px-2"
              aria-label={t('notion.chat.attach')}
              title={t('notion.chat.attachHint')}
              aria-expanded={notionPicking}
              disabled={sending}
              onClick={() => setNotionPicking((p) => !p)}
            >
              <BookOpen className="size-4" aria-hidden />
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="rounded-xl px-2"
            aria-label={t('mention.button')}
            title={t('mention.buttonHint')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => field.current?.mention()}
          >
            <AtSign className="size-4" aria-hidden />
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
          {stop && !text.trim() && files.length === 0 ? (
            <Button
              size="sm"
              variant="outline"
              className="rounded-xl @max-lg/composer:px-2"
              disabled={stop.stopping}
              aria-busy={stop.stopping}
              aria-label={t('cockpit.conversation.stop')}
              title={t('cockpit.conversation.stopHint')}
              onClick={stop.onStop}
            >
              {stop.stopping ? (
                <Spinner className="size-4" aria-hidden />
              ) : (
                <Square className="size-3.5 fill-current" aria-hidden />
              )}
              <span className="@max-lg/composer:sr-only">
                {stop.stopping
                  ? t('cockpit.conversation.stopping')
                  : t('cockpit.conversation.stop')}
              </span>
            </Button>
          ) : (
            <Button
              size="sm"
              className="rounded-xl @max-lg/composer:px-2"
              disabled={!canSend}
              aria-busy={sending}
              aria-label={t('cockpit.composer.send')}
              title={touch ? undefined : sendHint}
              onClick={submit}
            >
              {sending ? (
                <Spinner className="size-4" aria-hidden />
              ) : (
                <SendHorizontal className="size-4" aria-hidden />
              )}
              <span className="@max-lg/composer:sr-only">{t('cockpit.composer.send')}</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export function ConversationView({
  s: listed,
  returnTo,
  variant = 'classic',
}: {
  s: SessionView;
  returnTo?: string | null;
  /**
   * `focus`: edge to edge in the Focus frame, the composer floating over the chat's end. `bubble`: the agent bubble's
   * small panel: the status and the chat only (Stop is in the composer; the rest is one click away in the Cockpit).
   */
  variant?: 'classic' | 'focus' | 'bubble';
}) {
  const focus = variant === 'focus';
  const bubble = variant === 'bubble';
  const { t } = useTranslation();
  const { doc, versions, phase: link, session: streamed } = useConversation(listed.id);
  const docItems = useRef(doc.items);
  docItems.current = doc.items;
  const readItems = useCallback(() => docItems.current, []);
  // The stream reports the session's state the moment it changes; the list catches up on its next refresh.
  const s = useMemo<SessionView>(() => {
    if (!streamed) return listed;
    const { restorable: _old, ...rest } = listed;
    return {
      ...rest,
      state: streamed.state,
      waiting: streamed.waiting,
      exitCode: streamed.exitCode,
      ...(streamed.restorable ? { restorable: true } : {}),
    };
  }, [listed, streamed]);
  const figmaMentions = useMemo(
    () => (s.figma ?? []).map((f) => ({ label: f.label, url: f.url, auto: f.auto })),
    [s.figma],
  );
  const notionMentions = useMemo(
    () =>
      (s.notion ?? []).map((f) => ({ label: f.label, url: f.url, auto: f.auto, title: f.title })),
    [s.notion],
  );
  // Who answers when the transcript names no handoff: the session's own agent and account.
  const replyAgent = useMemo<SessionAgentRef | null>(
    () =>
      isConversationKind(s.kind)
        ? {
            kind: s.kind,
            label: s.account?.label ?? AGENT_LABELS[s.kind],
            ...(s.account ? { id: s.account.id } : {}),
          }
        : null,
    [s.kind, s.account],
  );
  const kill = useKillSession();
  const allSessions = useSessions().data;
  const bulkEnd = useBulkSessions();
  const { choose: chooseEnd, choiceDialog: endChoice } = useEndParts();
  const fresh = useSplitSession(listed.id);
  const navigateTo = useNavigate();
  const splitFresh = fresh.mutate;
  const continueFresh = useCallback(
    () =>
      splitFresh({ reason: 'fresh' }, { onSuccess: (next) => void navigateTo(sessionHref(next)) }),
    [splitFresh, navigateTo],
  );
  // The stream's latest fill, else the list's (a session opened before its first report in this tab).
  const usage = doc.context ?? s.context ?? null;
  // A chat has no workspace: no run bar, no repo files to mention, no MR.
  const chat = isChat(s);
  const wsId = chat ? null : s.workspaceId;
  // The workspace's registered repo (a worktree's comes from its parent): `!` mentions any MR of it.
  const workspaces = useWorkspaces();
  const repoId = useMemo(() => {
    const list = workspaces.data ?? [];
    const ws = wsId ? list.find((w) => w.id === wsId) : undefined;
    return (
      ws?.repoId ?? (ws?.parentId ? list.find((w) => w.id === ws.parentId)?.repoId : null) ?? null
    );
  }, [workspaces.data, wsId]);
  const repoMrs = useRepoMrs(repoId);
  // A session linked to an MR (a thread fix): the agent's draft replies can be posted to its threads.
  const replyTarget = useMemo(
    () =>
      s.mr && wsId
        ? { sessionId: s.id, repoId: s.mr.repoId, iid: s.mr.iid, workspaceId: wsId }
        : null,
    [s.id, s.mr, wsId],
  );
  const sessionMrs = useMemo(
    () => ({ list: repoMrs.all && sortMentionMrs(repoMrs.all), loading: repoMrs.loading }),
    [repoMrs.all, repoMrs.loading],
  );
  const [showEarlier, setShowEarlier] = useState(false);
  // On a phone the session controls fold behind one button, so the chat keeps the room.
  const [controlsOpen, setControlsOpen] = useState(false);
  // A first message that could not be sent says why when its chat opens.
  const [error, setError] = useState<string | null>(
    () => useDraftHandoff.getState().bySession[s.id]?.error ?? null,
  );
  useEffect(() => {
    useDraftHandoff.getState().takeError(s.id);
  }, [s.id]);
  const [runDraft, setRunDraft] = useState<RunDraft | null>(null);
  const runAction = (command: string) =>
    setRunDraft((d) => ({ command, n: (d?.n ?? 0) + 1, run: true }));
  // Jarvis ran a suggested command by voice (after the user's yes): it fills and runs here like the button does.
  const voiceRun = useVoiceRun((v) => v.bySession[s.id]);
  useEffect(() => {
    if (!voiceRun) return;
    const c = useVoiceRun.getState().take(s.id);
    if (c) setRunDraft((d) => ({ command: c, n: (d?.n ?? 0) + 1, run: true }));
  }, [voiceRun, s.id]);
  const scroller = useRef<HTMLDivElement>(null);
  const [quoteRoot, setQuoteRoot] = useState<HTMLElement | null>(null);
  const [pendingQuote, setPendingQuote] = useState<PendingCockpitQuote | null>(null);
  useEffect(() => setPendingQuote(null), [s.id]);
  // Focus: the floating dock's height, kept free under the last message; and whether the reader is at the end.
  const dock = useRef<HTMLDivElement>(null);
  const [dockHeight, setDockHeight] = useState(0);
  const [atEnd, setAtEnd] = useState(true);
  useEffect(() => {
    const el = dock.current;
    if (!focus || !el) return;
    const ro = new ResizeObserver(() => setDockHeight(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [focus]);
  const stick = useRef(true);
  // Paused = the host restarted: the chat is kept and the next message resumes the agent.
  const paused = s.state === 'exited' && !!s.restorable;
  const exited = s.state === 'exited' && !paused;
  const deciding = doc.items.some((it) => it.kind === 'ask' && !it.ask.outcome);
  // Working until the stream says the turn ended, even if the list still says "running".
  const working = !exited && s.state === 'running' && !doc.settled;
  const [stopping, setStopping] = useState(false);
  useEffect(() => {
    if (!working) setStopping(false);
  }, [working]);
  const status = statusOf(s, doc.mode, deciding, working, stopping);
  const statusLabel = t(`cockpit.conversation.status.${status.key}`);
  // Before the history arrived nothing on screen means "loading", never "a new session".
  const loading = link === 'connecting';
  const empty = !loading && doc.items.length === 0;
  const phase = phaseOf(s, doc.items, doc.mode);
  // The last answer's thread-reply card pushes by itself: no separate push step then.
  const replyCard = useMemo(() => {
    const last = doc.items.findLast((it) => it.kind === 'text');
    return !!last && parseThreadReplies(last.text).drafts.length > 0;
  }, [doc.items]);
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

  // Key points: beside the chat on a wide classic page (kept open or shut in this browser), over it otherwise.
  const keyPoints = useKeyPoints({
    sessionId: s.id,
    items: doc.items,
    ready: !loading && !bubble,
    working,
  });
  const column = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = column.current;
    if (!el || focus || bubble) return;
    const ro = new ResizeObserver(() => setWide(el.offsetWidth >= RAIL_MIN_WIDTH));
    ro.observe(el);
    return () => ro.disconnect();
  }, [focus, bubble]);
  const [railOpen, setRailOpen] = useState(() => readRailOpen());
  const [sheetOpen, setSheetOpen] = useState(false);
  const kpView = keyPoints.view;
  const showKeyPoints = !bubble && !empty && !loading;
  // The AI's points while on, plus the chat's plans (kept either way).
  const kpCount = (kpView?.enabled ? kpView.points.length : 0) + (kpView?.plans.length ?? 0);
  const docked = showKeyPoints && wide && railOpen && kpCount > 0;
  const [activeTurn, setActiveTurn] = useState(0);
  const spyFrame = useRef(0);
  const spy = () => {
    if (!(docked || sheetOpen) || spyFrame.current) return;
    spyFrame.current = requestAnimationFrame(() => {
      spyFrame.current = 0;
      const root = quoteRoot;
      const el = scroller.current;
      if (root && el) setActiveTurn(turnInView(root, el));
    });
  };
  useEffect(() => () => cancelAnimationFrame(spyFrame.current), []);
  const jumpTo = (from: number, to: number) => {
    const root = quoteRoot;
    if (!root) return;
    if (from <= foldedTurns) setShowEarlier(true);
    stick.current = false;
    setAtEnd(false);
    // Two frames: the earlier turns render first when they were folded.
    requestAnimationFrame(() => requestAnimationFrame(() => jumpToTurn(root, from, to)));
    if (!docked) setSheetOpen(false);
  };
  // A point picked on the sidebar's hold: jump once the history is in.
  const pendingJump = usePendingJump((x) => (x.jump?.sessionId === s.id ? x.jump : null));
  useEffect(() => {
    if (!pendingJump || loading || !quoteRoot || doc.items.length === 0) return;
    const timer = setTimeout(() => {
      usePendingJump.getState().set(null);
      jumpTo(pendingJump.turn, pendingJump.to);
    }, 150);
    return () => clearTimeout(timer);
    // `jumpTo` reads this render's fold; the jump runs once per pick.
  }, [pendingJump, loading, quoteRoot, doc.items.length]);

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
  const onStop = () => {
    setError(null);
    setStopping(true);
    void sendInput(s.id, JSON.stringify({ type: 'interrupt' })).catch((e: unknown) => {
      setStopping(false);
      fail(e);
    });
  };
  // "Grill me": Plan first, and the next message carries the interview rules. Picked any time (the composer toggle
  // on an empty session, the header later); it covers one message, then the session simply stays in Plan first.
  const [grill, setGrill] = useState<false | 'picked'>(false);
  // A paused session keeps its header picks here (and in this browser) until the reply that wakes it sends them.
  const [picks, setPicks] = useState<PausedPicks>(() => readPausedPicks(s.id));
  const savePicks = (next: PausedPicks) => {
    setPicks(next);
    writePausedPicks(s.id, next);
  };
  useEffect(() => {
    setPicks(readPausedPicks(s.id));
  }, [s.id]);
  // Woken some other way: the picks were meant for the reply that wakes it, so they lapse.
  useEffect(() => {
    if (!paused) {
      setPicks({});
      clearPausedPicks(s.id);
    }
  }, [paused, s.id]);
  const grillNext = grill === 'picked' || !!picks.grill;
  const composerMode: ComposerMode = grillNext ? 'grill' : (picks.mode ?? doc.mode);
  const pickMode = (m: ComposerMode) => {
    setGrill(m === 'grill' ? 'picked' : false);
    // Back to Chat by hand: suggested replies ask again before they switch to Allow everything.
    if (m === 'ask') setChatAllows(s.id, false);
    const next = sessionModeOf(m);
    if (paused) {
      savePicks({
        ...picks,
        mode: next !== doc.mode ? next : undefined,
        grill: m === 'grill' || undefined,
      });
      return;
    }
    if (next !== doc.mode) onCommand({ type: 'mode', mode: next });
  };
  const pickModel = (model: ModelPick) => {
    if (paused)
      savePicks({ ...picks, model: model !== (doc.model ?? 'default') ? model : undefined });
    else onCommand({ type: 'model', model });
  };
  // Prompt versions: the files question before going back (a workspace only: a chat has no checkpoints).
  const [filesAsk, setFilesAsk] = useState<{
    check: BranchFilesCheck;
    why: 'edit' | 'switch';
    resolve: (files: BranchFiles | null) => void;
  } | null>(null);
  /** What to do with the files; 'keep' when nothing differs, null when the user cancelled. */
  const askFiles = async (why: 'edit' | 'switch', turn?: number): Promise<BranchFiles | null> => {
    if (chat) return 'keep';
    const check = await branchCheck(s.id, turn);
    if (!filesDiffer(check)) return 'keep';
    return new Promise((resolve) => setFilesAsk({ check, why, resolve }));
  };
  const answerFiles = (files: BranchFiles | null) => {
    filesAsk?.resolve(files);
    setFilesAsk(null);
  };
  const [switching, setSwitching] = useState<number | null>(null);
  const onSwitch = (turn: number, version: number) => {
    setError(null);
    setSwitching(turn);
    branchSession(s.id, { op: 'switch', turn, version })
      .catch((e: unknown) => setError(t('cockpit.edit.switchFailed', { error: describeError(e) })))
      .finally(() => setSwitching(null));
  };
  const onEdit = async (turn: number, text: string, keepPaths: string[]): Promise<boolean> => {
    setError(null);
    try {
      const files = await askFiles('edit', turn);
      if (!files) return false;
      stick.current = true;
      await branchSession(s.id, {
        op: 'edit',
        turn,
        files,
        text,
        ...(keepPaths.length > 0 ? { keepPaths } : {}),
      });
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  };
  const promptVersions: PromptVersionsApi | null =
    exited || bubble || !isConversationKind(s.kind) || s.continuedIn
      ? null
      : { versions, working, switching, onSwitch, onEdit };
  const onSend = async (
    text: string,
    files: readonly AttachFile[],
    notionDocs?: readonly NotionDocLink[],
    pick?: ComposerMode,
  ): Promise<boolean> => {
    setError(null);
    stick.current = true;
    try {
      // The first message after a switch: the files can follow the version shown.
      if (versions.afterSwitch) {
        const files = await askFiles('switch');
        if (!files) return false;
        if (files !== 'keep') await branchSession(s.id, { op: 'files', files });
      }
      // Marked images add their marked copy and a legend of the marks under the text.
      const out = await withMarks(text, files);
      // A `/plan …` message picked its mode with it: that pick wins over the header's.
      const grilled = pick ? pick === 'grill' : grillNext;
      const picked = pick ? sessionModeOf(pick) : undefined;
      if (pick === 'ask') setChatAllows(s.id, false);
      // A paused session's header picks go first (the first one wakes the agent), then the message.
      const ahead = paused
        ? pausedPickCommands(
            picked ? { ...picks, mode: picked !== doc.mode ? picked : undefined } : picks,
          )
        : picked && picked !== doc.mode
          ? [{ type: 'mode', mode: picked }]
          : [];
      for (const c of ahead) await sendInput(s.id, JSON.stringify(c));
      await sendPrompt(
        s.id,
        grilled ? withGrill(out.text) : out.text,
        out.attachments.length > 0 ? out.attachments : undefined,
        notionDocs?.length ? [...notionDocs] : undefined,
      );
      if (grilled || pick) setGrill(false);
      setPicks({});
      clearPausedPicks(s.id);
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  };

  // The agent's last reply, once its turn ended and nothing waits on the user: the composer reads it for suggestions.
  const lastReply = useMemo(() => {
    const last = doc.items.at(-1);
    if (!doc.settled || deciding || last?.kind !== 'text') return null;
    const userAt = doc.items.findLastIndex((it) => it.kind === 'user');
    return {
      text: last.text,
      turn: doc.items.filter((it) => it.kind === 'user').length,
      toolsRan: doc.items.slice(userAt + 1).some((it) => it.kind === 'tools'),
    };
  }, [doc.items, doc.settled, deciding]);
  // A refused change, the agent's offer, or a suggested reply asking for a change: switch to Allow everything, then send
  // the go-ahead (or the reply).
  const allowAndContinue = async (text?: string) => {
    setError(null);
    stick.current = true;
    setGrill(false);
    try {
      // A paused session's other picks go first (the first one wakes the agent); its mode pick gives way to this one.
      const ahead = paused
        ? pausedPickCommands({ ...picks, mode: undefined, grill: undefined })
        : [];
      for (const c of ahead) await sendInput(s.id, JSON.stringify(c));
      await sendInput(s.id, JSON.stringify({ type: 'mode', mode: 'acceptEdits' }));
      await sendPrompt(s.id, text ?? t('cockpit.suggest.continueMessage'));
      setPicks({});
      clearPausedPicks(s.id);
    } catch (e) {
      fail(e);
    }
  };

  return (
    <AskWorkspace.Provider value={wsId}>
      <AskSession.Provider value={s.id}>
        <SessionReplyAgent.Provider value={replyAgent}>
          <SessionMrs.Provider value={sessionMrs}>
            <MrMentionContext.Provider value={repoId ? repoMrs.byIid : null}>
              <SessionFigma.Provider value={figmaMentions}>
                <SessionNotion.Provider value={notionMentions}>
                  <SessionIdContext.Provider value={s.id}>
                    <SessionContextUsage.Provider value={usage}>
                      <ThreadReplyTarget.Provider value={replyTarget}>
                        <div
                          className={cn(
                            'flex min-h-0 min-w-0 flex-1 flex-col',
                            focus ? '@container' : 'gap-2 sm:gap-3',
                          )}
                        >
                          <div
                            className={cn(
                              'flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground',
                              focus && 'px-3 py-2 md:px-6',
                              bubble && 'px-3 pt-2',
                            )}
                          >
                            {/* On a phone the meter under the header shows progress; the steps would take a row of the chat. */}
                            {/* Focus: the steps show once the pane is wide enough to keep the controls on the same line. */}
                            <span
                              className={
                                bubble
                                  ? 'hidden'
                                  : focus
                                    ? 'hidden @5xl:contents'
                                    : 'contents max-sm:hidden'
                              }
                            >
                              <PhaseTrack
                                now={phase.now}
                                done={phase.done}
                                planned={phase.planned}
                              />
                            </span>
                            <span className="flex min-w-0 items-center gap-1.5">
                              {status.key === 'moved' ? (
                                <Lock
                                  className="size-3.5 shrink-0 text-muted-foreground"
                                  aria-hidden
                                />
                              ) : (
                                <span
                                  className={cn('size-2 shrink-0 rounded-full', status.dot)}
                                  aria-hidden
                                />
                              )}
                              <span
                                className={cn(
                                  'truncate text-sm',
                                  status.key === 'moved'
                                    ? 'text-muted-foreground'
                                    : phase.needsYou
                                      ? 'font-semibold text-emphasis'
                                      : 'text-foreground',
                                )}
                                role="status"
                              >
                                {statusLabel}
                              </span>
                              {link === 'retrying' && (
                                <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                                  <Spinner className="size-3" aria-hidden />
                                  {t('cockpit.conversation.reconnecting')}
                                </span>
                              )}
                            </span>
                            {/* The bubble hides the header controls, so its mode pick lives here once the chat has
                            started (an empty one has the toggle in its composer). The task count sits beside it,
                            as `3/7` only, so both fit on one line on a phone. */}
                            {bubble && (
                              <span className="ml-auto flex shrink-0 items-center gap-1.5 empty:hidden">
                                <TaskChip tasks={doc.tasks} working={working} session={s} compact />
                                {!exited && !empty && (
                                  <ModeToggle mode={composerMode} onChange={pickMode} compact />
                                )}
                              </span>
                            )}
                            <MrBackLink s={s} />
                            {!chat && <CreateMrChip s={s} />}
                            <BenchBackLink to={returnTo} />
                            {/* On a phone the controls open from one button (Stop is in the composer). */}
                            <span
                              className={cn(
                                'ml-auto flex shrink-0 items-center gap-1 sm:hidden',
                                bubble && 'hidden',
                              )}
                            >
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
                                'flex max-w-full min-w-0 items-center gap-2 overflow-x-auto max-sm:w-full max-sm:[scrollbar-width:none] sm:ml-auto sm:[scrollbar-width:thin] [&>*]:shrink-0',
                                !controlsOpen && 'max-sm:hidden',
                                bubble && 'hidden!',
                              )}
                            >
                              <TaskChip tasks={doc.tasks} working={working} session={s} />
                              {!exited && isConversationKind(s.kind) && (
                                <SessionAgentSwitch
                                  sessionId={s.id}
                                  kind={s.kind}
                                  accountId={s.account?.id}
                                  working={working}
                                />
                              )}
                              {/* Paused too: the picks wait for the reply that wakes the agent. */}
                              {!exited && (
                                <>
                                  <Select
                                    aria-label={t('cockpit.conversation.mode.label')}
                                    className="h-8 w-auto text-xs"
                                    value={composerMode}
                                    onChange={(e) => pickMode(e.target.value as ComposerMode)}
                                  >
                                    {COMPOSER_MODES.map((m) => (
                                      <option key={m} value={m}>
                                        {m === 'grill'
                                          ? t('cockpit.conversation.mode.grill')
                                          : modeLabel(t, m)}
                                      </option>
                                    ))}
                                  </Select>
                                  {isConversationKind(s.kind) &&
                                  !ENGINE_CAPS[s.kind].liveModelSwitch ? (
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
                                      value={picks.model ?? doc.model ?? 'default'}
                                      onChange={(e) => pickModel(e.target.value as ModelPick)}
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
                              {showKeyPoints && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-8 px-2 text-xs"
                                  aria-pressed={docked || sheetOpen}
                                  onClick={() => {
                                    if (docked) {
                                      setRailOpen(false);
                                      writeRailOpen(false);
                                    } else if (wide && kpCount > 0 && !sheetOpen) {
                                      setRailOpen(true);
                                      writeRailOpen(true);
                                    } else setSheetOpen((o) => !o);
                                  }}
                                >
                                  <ListTree className="size-3.5" aria-hidden />
                                  {kpCount > 0
                                    ? t('chatView.keyPoints.openCount', { count: kpCount })
                                    : t('chatView.keyPoints.open')}
                                </Button>
                              )}
                              <ExportMenu
                                disabled={exited || empty || loading || working || deciding}
                                onExport={(mode) => void onSend(exportPrompt(mode), [])}
                              />
                              {/* A chat is kept until it is deleted from the list; Stop for a reply is in the composer. */}
                              {!chat && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-8 px-2"
                                  disabled={kill.isPending}
                                  aria-busy={kill.isPending}
                                  onClick={async () => {
                                    setError(null);
                                    // The live part of a work with earlier parts: end this part, or all of them.
                                    const chain =
                                      !exited && allSessions ? chainToEnd(s, allSessions) : null;
                                    if (!chain) {
                                      kill.mutate(s.id, { onError: fail });
                                      return;
                                    }
                                    const pick = await chooseEnd({
                                      name: sessionLabel(s, allSessions ?? [s], t),
                                      total: chain.length,
                                      chat: false,
                                    });
                                    if (pick === 'this') kill.mutate(s.id, { onError: fail });
                                    if (pick === 'all') {
                                      bulkEnd.mutate(
                                        { ids: chain.map((p) => p.id), op: { kind: 'end' } },
                                        { onError: fail },
                                      );
                                    }
                                  }}
                                >
                                  {kill.isPending ? (
                                    <Spinner className="size-3.5" aria-hidden />
                                  ) : (
                                    <X className="size-3.5" aria-hidden />
                                  )}{' '}
                                  {t(
                                    kill.isPending
                                      ? exited
                                        ? 'cockpit.conversation.closing'
                                        : 'cockpit.conversation.ending'
                                      : exited
                                        ? 'cockpit.conversation.close'
                                        : 'cockpit.conversation.end',
                                  )}
                                </Button>
                              )}
                              {endChoice}
                            </div>
                            {/* Ship state and PRs: their own wrapping line, shown on a phone too. */}
                            {!bubble && <ShipChip session={s} className="basis-full" />}
                          </div>
                          <div
                            className={cn('ck-meter', !focus && !bubble && '-mx-2.5 md:-mx-6')}
                            data-live={working ? '' : undefined}
                            role="presentation"
                          >
                            <span
                              style={{
                                transform: `scaleX(${phaseProgress(phase.now, phase.done)})`,
                              }}
                            />
                          </div>

                          {/* A new session: the question and the editor sit together in the middle, like an empty page. */}
                          <div
                            ref={column}
                            className={cn(
                              'relative flex min-h-0 min-w-0 flex-1 flex-col gap-2',
                              docked && 'pr-64',
                              empty && 'justify-center',
                              focus && empty && 'px-3 md:px-8',
                            )}
                          >
                            <div
                              ref={scroller}
                              className={cn(
                                'min-h-0 overflow-y-auto @container',
                                !empty && 'flex-1',
                                focus && 'px-3 md:px-8',
                                bubble && 'px-3',
                              )}
                              style={focus && !empty ? { paddingBottom: dockHeight } : undefined}
                              onScroll={(e) => {
                                const el = e.currentTarget;
                                stick.current =
                                  el.scrollHeight - el.scrollTop - el.clientHeight < 80;
                                if (stick.current !== atEnd) setAtEnd(stick.current);
                                spy();
                              }}
                            >
                              <div
                                ref={setQuoteRoot}
                                className={cn(
                                  'mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-5 px-1',
                                  focus ? 'pt-6 pb-4' : 'py-2',
                                )}
                              >
                                {empty && <EmptyIntro chat={chat} mode={composerMode} />}
                                {loading && <HistoryLoading />}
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
                                <PromptVersionsCtx.Provider value={promptVersions}>
                                  {doc.items.map((item, i) =>
                                    i < foldBefore ? null : (
                                      <Fragment key={i}>
                                        {/* Focus: each block settles in as it arrives (CSS, on mount only). */}
                                        <div
                                          className={focus ? 'ck-arrive grid' : 'contents'}
                                          data-turn={turns[i]}
                                          data-turn-start={
                                            item.kind === 'user' ? turns[i] : undefined
                                          }
                                        >
                                          <AskRoundsSource.Provider value={readItems}>
                                            <Block
                                              item={item}
                                              turn={turns[i]!}
                                              paused={paused}
                                              onCommand={onCommand}
                                            />
                                          </AskRoundsSource.Provider>
                                        </div>
                                        {exportCardAfter(doc.items, i, working, s.title)}
                                      </Fragment>
                                    ),
                                  )}
                                </PromptVersionsCtx.Provider>
                                {working &&
                                  doc.items.length > 0 &&
                                  doc.items.at(-1)?.kind !== 'tools' && (
                                    <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                                      <Spinner className="size-3.5" aria-hidden />
                                      {statusLabel}
                                    </p>
                                  )}
                              </div>
                            </div>
                            {!exited && (
                              <CockpitQuoteBar root={quoteRoot} onQuote={setPendingQuote} />
                            )}
                            <ChatActions root={quoteRoot} onQuote={setPendingQuote} />
                            {showKeyPoints && (docked || sheetOpen) && (
                              <div
                                className={cn(
                                  'absolute z-20',
                                  docked ? 'inset-y-0 right-0 w-64' : 'top-1 right-2',
                                )}
                              >
                                <KeyPointsPanel
                                  sessionId={s.id}
                                  view={kpView}
                                  turns={keyPoints.turns}
                                  total={keyPoints.total}
                                  updating={keyPoints.updating}
                                  activeTurn={activeTurn}
                                  docked={docked}
                                  onClose={() => {
                                    if (docked) {
                                      setRailOpen(false);
                                      writeRailOpen(false);
                                    }
                                    setSheetOpen(false);
                                  }}
                                  onJump={(p) => jumpTo(p.turnFrom, p.turnTo)}
                                  onContinueHere={(p, summary) => {
                                    setPendingQuote({
                                      text: `**${p.title}**\n\n${summary}`,
                                      turn: p.turnFrom,
                                    });
                                    if (!docked) setSheetOpen(false);
                                  }}
                                  onContinueNew={
                                    exited
                                      ? undefined
                                      : (p, summary) => {
                                          stashPendingDraft(
                                            `${t('chatView.keyPoints.continueDraft', {
                                              title: p.title,
                                              from: p.turnFrom,
                                              to: p.turnTo,
                                            })}\n\n${summary}\n\n`,
                                          );
                                          splitFresh(
                                            { reason: 'fresh' },
                                            {
                                              onSuccess: (next) =>
                                                void navigateTo(sessionHref(next)),
                                              // Not handed over: the next message box must not pick it up.
                                              onError: (e) => {
                                                takePendingDraft();
                                                fail(e);
                                              },
                                            },
                                          );
                                        }
                                  }
                                  canContinueNew={!working && !deciding && !fresh.isPending}
                                />
                              </div>
                            )}

                            {focus && !empty && !atEnd && (
                              <button
                                type="button"
                                onClick={() => {
                                  const el = scroller.current;
                                  if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
                                }}
                                aria-label={t('cockpit.focus.latest')}
                                title={t('cockpit.focus.latest')}
                                style={{ bottom: dockHeight + 8 }}
                                className="ck-arrive absolute left-1/2 z-10 grid size-9 -translate-x-1/2 place-items-center rounded-full border bg-popover text-muted-foreground shadow-lift hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                              >
                                <ArrowDown className="size-4" aria-hidden />
                              </button>
                            )}
                            <div
                              ref={dock}
                              className={cn(
                                focus &&
                                  !empty &&
                                  'ck-float absolute inset-x-0 bottom-0 px-3 pt-8 pb-3 md:px-8 md:pb-5',
                                focus && !empty && 'pb-[max(0.75rem,env(safe-area-inset-bottom))]',
                              )}
                            >
                              <div
                                className={cn(
                                  'mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-2',
                                  bubble && 'px-3 pb-3',
                                )}
                              >
                                <ActionsBox
                                  s={s}
                                  wsId={wsId}
                                  repoId={repoId}
                                  items={doc.items}
                                  working={working}
                                  deciding={deciding}
                                  exited={exited}
                                  replyCard={replyCard}
                                  canRun={!!wsId && !empty && !bubble && !isChat(s)}
                                  mode={composerMode}
                                  onSend={(text) => void onSend(text, [])}
                                  onAllowAndSend={(text) => void allowAndContinue(text)}
                                  onRun={runAction}
                                  onTellAgent={exited ? undefined : (text) => void onSend(text, [])}
                                />
                                {error && <p className="text-sm text-destructive">{error}</p>}
                                <FilesDialog
                                  key={filesAsk ? 'open' : 'closed'}
                                  check={filesAsk?.check ?? null}
                                  why={filesAsk?.why ?? 'edit'}
                                  onPick={answerFiles}
                                  onCancel={() => answerFiles(null)}
                                />
                                {wsId && !empty && !bubble && (
                                  <RunPanel
                                    workspaceId={wsId}
                                    draft={runDraft}
                                    onTellAgent={
                                      exited ? undefined : (text) => void onSend(text, [])
                                    }
                                    hidePush={mrPushOwnsPush(s, replyCard)}
                                    mr={s.mr}
                                  />
                                )}
                                {!exited && !empty && (
                                  <RelayRebuildCard workspaceId={s.workspaceId} working={working} />
                                )}
                                {s.continuedFrom && (
                                  <ContinuedBanner from={s.continuedFrom} s={s} />
                                )}
                                {s.cameBackFrom && !s.continuedIn && (
                                  <ContinuedBanner cameBack={s.cameBackFrom} s={s} />
                                )}
                                {s.continuedIn ? (
                                  <ContinuedBanner to={s.continuedIn} s={s} />
                                ) : exited ? (
                                  <p className="py-2 text-center text-sm text-muted-foreground">
                                    {t('cockpit.conversation.ended')}
                                  </p>
                                ) : (
                                  <>
                                    {figmaMentions.length > 0 && (
                                      <FigmaLabelsNote figma={figmaMentions} />
                                    )}
                                    {notionMentions.length > 0 && (
                                      <NotionLabelsNote notion={notionMentions} />
                                    )}
                                    <Editor
                                      sessionId={s.id}
                                      workspaceId={wsId}
                                      onSend={onSend}
                                      pendingQuote={pendingQuote}
                                      onClearQuote={() => setPendingQuote(null)}
                                      modeChip={!empty && !bubble}
                                      size={deciding ? 'small' : empty ? 'large' : 'normal'}
                                      capsule={focus}
                                      figmaPrompt={s.kind === 'claude' ? { working } : undefined}
                                      notionDocs={isConversationKind(s.kind)}
                                      stop={working ? { stopping, onStop } : undefined}
                                      suggest={{
                                        mode: composerMode,
                                        onMode: pickMode,
                                        contextPct: contextPct(usage),
                                        first: empty,
                                        onFresh:
                                          !working && !deciding && !empty
                                            ? continueFresh
                                            : undefined,
                                        freshPending: fresh.isPending,
                                        freshError: fresh.error ? describeError(fresh.error) : null,
                                        refused: doc.refused,
                                        reply: lastReply,
                                        onAllowAndContinue: () => void allowAndContinue(),
                                      }}
                                      tools={
                                        empty ? (
                                          <>
                                            <ModeToggle mode={composerMode} onChange={pickMode} />
                                            {!bubble && <KeyPointsToggle sessionId={s.id} />}
                                          </>
                                        ) : usage ? (
                                          <ContextMeter usage={usage} className="px-1.5" />
                                        ) : undefined
                                      }
                                      placeholder={t(
                                        deciding
                                          ? 'cockpit.conversation.placeholder.deciding'
                                          : working
                                            ? 'cockpit.conversation.placeholder.working'
                                            : empty
                                              ? chat || composerMode === 'ask'
                                                ? 'cockpit.conversation.placeholder.chat'
                                                : 'cockpit.conversation.placeholder.task'
                                              : grillNext
                                                ? 'cockpit.conversation.placeholder.grill'
                                                : 'cockpit.conversation.placeholder.reply',
                                      )}
                                    />
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      </ThreadReplyTarget.Provider>
                    </SessionContextUsage.Provider>
                  </SessionIdContext.Provider>
                </SessionNotion.Provider>
              </SessionFigma.Provider>
            </MrMentionContext.Provider>
          </SessionMrs.Provider>
        </SessionReplyAgent.Provider>
      </AskSession.Provider>
    </AskWorkspace.Provider>
  );
}

/** The empty page's question: what the agent will do with the first message, in the session's mode. */
export function EmptyIntro({ chat, mode }: { chat: boolean; mode: ComposerMode }) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-1 pb-3 text-center">
      <p className="text-xl font-medium tracking-tight">
        {t(
          chat && (mode === 'ask' || mode === 'acceptEdits')
            ? 'cockpit.conversation.empty.chatTitle'
            : 'cockpit.conversation.empty.title',
        )}
      </p>
      <p className="text-sm text-muted-foreground">
        {t(
          mode === 'grill'
            ? 'cockpit.conversation.empty.grill'
            : mode === 'plan'
              ? 'cockpit.conversation.empty.plan'
              : mode === 'ask'
                ? 'cockpit.conversation.empty.chat'
                : 'cockpit.conversation.empty.direct',
        )}
      </p>
    </div>
  );
}

/**
 * The history on its way: placeholder turns, so an opened chat never looks empty. Shown after a beat (a quick replay
 * just appears), with a note when the connection takes long.
 */
function HistoryLoading() {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const a = setTimeout(() => setShown(true), 200);
    const b = setTimeout(() => setSlow(true), 4_000);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, []);
  if (!shown) return null;
  return (
    <div className="grid gap-5" role="status" aria-live="polite">
      <div className="ml-auto h-14 w-2/3 animate-pulse rounded-surface bg-emphasis/[0.06]" />
      <div className="grid gap-2">
        <div className="h-3.5 w-11/12 animate-pulse rounded bg-muted" />
        <div className="h-3.5 w-4/5 animate-pulse rounded bg-muted" />
        <div className="h-3.5 w-3/5 animate-pulse rounded bg-muted" />
      </div>
      <p className="flex items-center justify-center gap-1.5 text-sm text-muted-foreground">
        <Spinner className="size-3.5" aria-hidden />
        {t('cockpit.conversation.loading')}
      </p>
      {slow && (
        <p className="text-center text-xs text-muted-foreground">
          {t('cockpit.conversation.slow')}
        </p>
      )}
    </div>
  );
}

/** The Notion docs this session knows, so the person can mention them in the chat and in answers. */
function NotionLabelsNote({ notion }: { notion: readonly MentionNotion[] }) {
  const { t } = useTranslation();
  return (
    <p className="mb-1.5 px-1 text-xs text-muted-foreground">
      {t('notion.chat.labelsNote', { count: notion.length })}{' '}
      {notion.map((f, i) => (
        <span key={f.label}>
          {i > 0 && ', '}
          <a
            href={safeNotionHref(f.url)}
            target="_blank"
            rel="noreferrer"
            title={f.title ?? f.url}
            className="font-mono text-foreground underline-offset-2 hover:underline"
          >
            @notion:{f.label}
          </a>
        </span>
      ))}
    </p>
  );
}

const safeNotionHref = (url: string): string | undefined =>
  /^https:\/\/([a-z0-9-]+\.)*notion\.(so|site|com)\//i.test(url) ? url : undefined;

/** The Figma labels this session knows, so the person can mention them in the chat and in answers. */
function FigmaLabelsNote({ figma }: { figma: readonly MentionFigma[] }) {
  const { t } = useTranslation();
  return (
    <p className="text-xs text-muted-foreground">
      {t('cockpit.figmaLabels.note', { count: figma.length })}{' '}
      {figma.map((f, i) => (
        <span key={f.label}>
          {i > 0 && ', '}
          <a
            href={safeFigmaHref(f.url)}
            target="_blank"
            rel="noreferrer"
            className="font-mono text-foreground underline-offset-2 hover:underline"
            title={f.auto ? t('cockpit.figmaLabels.auto') : f.url}
          >
            @figma:{f.label}
          </a>
        </span>
      ))}
    </p>
  );
}

const safeFigmaHref = (url: string): string | undefined =>
  /^https:\/\/([a-z0-9-]+\.)*figma\.com\//i.test(url) ? url : undefined;
