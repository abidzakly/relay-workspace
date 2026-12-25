import { useMutation } from '@tanstack/react-query';
import {
  FileText,
  GitMerge,
  ListChecks,
  MessageCircle,
  MessagesSquare,
  RefreshCcw,
  ShieldAlert,
  Sparkles,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { emitTour } from '@/tour/tourBus';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import { Spinner } from '@/components/loading';
import { Button } from '@/components/ui/button';
import { describeError, get } from '@/lib/api';
import type { ComposerMode } from '@/lib/chatApi';
import { suggest, type SuggestInput, type SuggestionKind } from './heuristics';
import { useModeSuggestAi } from './useModeSuggestAi';
import { generatedByWho } from '@/components/GeneratedBy';

/** Suggestions the user waved away, per composer, until its draft is sent. */
export const useDismissedSuggestions = create<{
  byDraft: Readonly<Record<string, readonly string[]>>;
  dismiss: (draft: string, key: string) => void;
  clear: (draft: string) => void;
}>((set) => ({
  byDraft: {},
  dismiss: (draft, key) =>
    set((s) => ({ byDraft: { ...s.byDraft, [draft]: [...(s.byDraft[draft] ?? []), key] } })),
  clear: (draft) =>
    set((s) => {
      if (!s.byDraft[draft]) return s;
      const { [draft]: _gone, ...rest } = s.byDraft;
      return { byDraft: rest };
    }),
}));

interface MrThreadsFile {
  iid: number;
  title: string;
  threads: number;
  markdown: string;
}

const ICON: Record<SuggestionKind, LucideIcon> = {
  grill: MessagesSquare,
  plan: ListChecks,
  chat: MessageCircle,
  allow: Zap,
  offer: Zap,
  refused: ShieldAlert,
  fresh: RefreshCcw,
  attach: FileText,
  mrThreads: GitMerge,
};

/** The verb of a refused change, by the tool that tried it. */
function triedVerb(tool: string): 'edit' | 'write' | 'run' | 'other' {
  if (tool === 'Write') return 'write';
  if (tool === 'Edit' || tool === 'NotebookEdit' || tool === 'MultiEdit') return 'edit';
  if (tool === 'Bash') return 'run';
  return 'other';
}

/** What the composer offers the suggestions: its mode, the session's state and ways to change the draft. */
export interface ComposerSuggestProps {
  mode: ComposerMode;
  onMode: (m: ComposerMode) => void;
  /** The context window's fill in %, null when unknown. */
  contextPct: number | null;
  /** No message was sent in this chat yet. */
  first: boolean;
  /** Continue in a new session with a summary; unset when that is not possible now. */
  onFresh?: (() => void) | undefined;
  freshPending?: boolean;
  freshError?: string | null;
  /** Chat mode refused a change the agent tried. */
  refused?: SuggestInput['refused'];
  /** The agent's last reply, once its turn ended and nothing waits on the user. */
  reply?: SuggestInput['reply'];
  /** Switch to Allow everything and tell the agent to go ahead (a refusal, or an offer in its reply). */
  onAllowAndContinue?: (() => void) | undefined;
}

/**
 * One suggestion over the composer, like the Figma link card: what it noticed, one button to act on it, and "Keep as
 * is". It never blocks Send.
 */
export function ComposerSuggestion({
  draftKey,
  text,
  pastedLines,
  pastedTableRows = 0,
  onAttachPaste,
  onAttachFile,
  ...p
}: ComposerSuggestProps & {
  draftKey: string;
  text: string;
  /** Lines of the long paste still in the draft (0: none). */
  pastedLines: number;
  /** The long paste is a table of this many rows: it is offered as a .csv file. */
  pastedTableRows?: number;
  /** Moves the long paste out of the draft into a file. */
  onAttachPaste: () => void;
  onAttachFile: (file: File) => void;
}) {
  const { t } = useTranslation();
  const dismissed = useDismissedSuggestions((s) => s.byDraft[draftKey]);
  const dismiss = useDismissedSuggestions((s) => s.dismiss);
  const input: SuggestInput = {
    text,
    mode: p.mode,
    contextPct: p.contextPct,
    first: p.first,
    pastedLines,
    canContinueFresh: !!p.onFresh,
    refused: p.refused ?? null,
    reply: p.reply ?? null,
  };
  const ai = useModeSuggestAi(input);
  const s = useMemo(
    () => suggest({ ...input, ai }),
    // `input` is rebuilt each render; its parts are the deps.
    [text, p.mode, p.contextPct, p.first, pastedLines, p.onFresh, p.refused, p.reply, ai],
  );
  // Missions of the tour: the helper really did show up for what was typed or pasted (nothing is sent).
  const shownKey = s && !dismissed?.includes(s.key) ? s.key : null;
  useEffect(() => {
    if (shownKey?.startsWith('mode:')) emitTour('composer.mode');
    else if (shownKey?.startsWith('mr:')) emitTour('composer.mrLink');
  }, [shownKey]);
  const threads = useMutation<MrThreadsFile, Error, string>({
    mutationFn: (url) => get(`/api/cockpit/mr-threads?url=${encodeURIComponent(url)}`),
    onSuccess: (r, url) => {
      if (r.threads > 0) {
        onAttachFile(new File([r.markdown], `mr-${r.iid}-threads.md`, { type: 'text/markdown' }));
      }
      dismiss(draftKey, `mr:${url}`);
    },
  });
  if (!s || dismissed?.includes(s.key)) {
    return threads.data && threads.data.threads === 0 ? (
      <p className="mx-3 mt-3 text-xs text-muted-foreground">
        {t('cockpit.suggest.mrThreads.none')}
      </p>
    ) : null;
  }
  const Icon = ICON[s.kind];
  // A long table goes as a .csv: its own words.
  const copyKey = s.kind === 'attach' && pastedTableRows > 0 ? 'attachTable' : s.kind;
  const pending =
    (s.kind === 'fresh' && p.freshPending) || (s.kind === 'mrThreads' && threads.isPending);
  const error =
    s.kind === 'fresh'
      ? p.freshError
      : s.kind === 'mrThreads' && threads.error
        ? describeError(threads.error)
        : null;
  const act = () => {
    switch (s.kind) {
      case 'grill':
      case 'plan':
        p.onMode(s.kind);
        break;
      case 'chat':
        p.onMode('ask');
        break;
      case 'allow':
        p.onMode('acceptEdits');
        break;
      case 'refused':
      case 'offer':
        if (p.onAllowAndContinue) p.onAllowAndContinue();
        else p.onMode('acceptEdits');
        break;
      case 'fresh':
        p.onFresh?.();
        break;
      case 'attach':
        onAttachPaste();
        break;
      case 'mrThreads':
        if (s.url) threads.mutate(s.url);
        break;
    }
  };
  return (
    <div
      role="status"
      data-tour="composer-suggest"
      className="mx-3 mt-3 grid gap-2 rounded-xl border bg-muted/40 px-3 py-2.5 text-xs"
    >
      <div className="flex items-start gap-2">
        <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <div className="grid min-w-0 gap-0.5">
          <span className="font-medium text-foreground">
            {t(`cockpit.suggest.${copyKey}.title`, {
              pct: p.contextPct ?? 0,
              count: copyKey === 'attachTable' ? pastedTableRows : pastedLines,
            })}
          </span>
          <span className="text-muted-foreground">
            {s.kind === 'refused' && p.refused
              ? t('cockpit.suggest.refused.body', {
                  what: t(`cockpit.suggest.refused.tried.${triedVerb(p.refused.tool)}`, {
                    target: p.refused.summary,
                  }),
                })
              : t(`cockpit.suggest.${copyKey}.body`)}
          </span>
          {s.key.startsWith('ai:') && (
            <span className="flex items-center gap-1 text-muted-foreground/80">
              <Sparkles className="size-3" aria-hidden />
              {s.by
                ? t('aiInfo.by.suggested', { who: generatedByWho(s.by, t) })
                : t('cockpit.suggest.byAi')}
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" className="h-7 px-2.5 text-xs" disabled={pending} onClick={act}>
          {pending && <Spinner className="size-3.5" aria-hidden />}
          {t(`cockpit.suggest.${copyKey}.action`)}
        </Button>
        {s.kind === 'grill' && (p.mode === 'acceptEdits' || p.mode === 'ask') && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-xs"
            onClick={() => p.onMode('plan')}
          >
            {t('cockpit.suggest.plan.action')}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2.5 text-xs"
          disabled={pending}
          onClick={() => dismiss(draftKey, s.key)}
        >
          {t('cockpit.suggest.keep')}
        </Button>
        {error && <span className="text-destructive">{error}</span>}
      </div>
    </div>
  );
}
