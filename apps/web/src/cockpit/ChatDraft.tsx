import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { withGrill, type CockpitSession, type NotionDocLink } from '@relay/shared';
import { Spinner } from '@/components/loading';
import { MentionText, type MentionTextMark } from '@/components/mention/MentionText';
import { describeError } from '@/lib/api';
import {
  CHAT_START_MODE,
  sessionModeOf,
  useChatConfig,
  useStartChat,
  type ComposerMode,
} from '@/lib/chatApi';
import { sendPrompt } from '@/lib/sessionApi';
import { cn } from '@/lib/utils';
import type { AttachFile } from './attachments';
import { useDraftHandoff } from './draftHandoff';
import { markHexes, withMarks } from './marks';
import { Editor, EmptyIntro, keepDraft } from './ConversationView';
import { ModeToggle } from './ModeToggle';

/**
 * A new chat before it exists: the empty page and its composer, shown at once. The chat (its folder and agent) is made
 * when the first message is sent, with each step on screen, so "New chat" never waits on the server.
 */

/** The `session` URL value of a new chat: `new`, or `new.<projectId>` for a chat in a project. */
export const draftParam = (projectId?: string | null): string =>
  projectId ? `new.${projectId}` : 'new';

/** The project of a new chat's `session` URL value; undefined when the value is not a new chat. */
export function parseDraftParam(v: string | null): { projectId: string | null } | undefined {
  if (v === 'new') return { projectId: null };
  if (v?.startsWith('new.')) return { projectId: v.slice(4) };
  return undefined;
}

type Step = 'starting' | 'sending';

export function ChatDraft({
  projectId,
  focus,
  onStarted,
}: {
  projectId: string | null;
  focus: boolean;
  /** The chat exists and has its first message: open it. */
  onStarted: (s: CockpitSession) => void;
}) {
  const { t } = useTranslation();
  const config = useChatConfig();
  const project = projectId ? config.data?.projects.find((p) => p.id === projectId) : undefined;
  const start = useStartChat();
  const [picked, setMode] = useState<ComposerMode>(CHAT_START_MODE);
  const [step, setStep] = useState<Step | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  // The sent message's marks, so the preview shows them as chips like the chat will.
  const [sentMarks, setSentMarks] = useState<ReadonlyMap<string, MentionTextMark>>(new Map());
  const [error, setError] = useState<string | null>(null);

  const onSend = async (
    text: string,
    files: readonly AttachFile[],
    notionDocs?: readonly NotionDocLink[],
    pick?: ComposerMode,
  ): Promise<boolean> => {
    // A `/plan …` message picks the new chat's mode with it.
    const mode = pick ?? picked;
    if (pick) setMode(pick);
    setError(null);
    setSent(text);
    setSentMarks(new Map([...markHexes(files)].map(([id, hex]) => [id, { hex }])));
    setStep('starting');
    let s: CockpitSession;
    try {
      s = await start.mutateAsync({
        ...(projectId ? { projectId } : {}),
        mode: sessionModeOf(mode),
      });
    } catch (e) {
      // The composer comes back with the message in it (it was hidden while starting).
      keepDraft(draftParam(projectId), text);
      setError(describeError(e));
      setStep(null);
      setSent(null);
      return false;
    }
    setStep('sending');
    try {
      const out = await withMarks(text, files);
      await sendPrompt(
        s.id,
        mode === 'grill' ? withGrill(out.text) : out.text,
        out.attachments.length > 0 ? out.attachments : undefined,
        notionDocs?.length ? [...notionDocs] : undefined,
      );
    } catch (e) {
      // The chat exists: it opens with the message, its files and their marks back in its composer, and says why.
      keepDraft(s.id, text);
      useDraftHandoff.getState().push(s.id, {
        files: files.map((f) => ({ file: f.file, marks: f.marks })),
        error: t('cockpit.conversation.draft.sendFailed', { reason: describeError(e) }),
      });
    }
    onStarted(s);
    return true;
  };

  const busy = step !== null;
  return (
    <div
      className={cn(
        'relative flex min-h-0 min-w-0 flex-1 flex-col justify-center gap-2',
        focus && 'px-3 md:px-8',
      )}
    >
      <div className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-5 px-1 py-2">
        {sent ? (
          <div className="grid gap-3">
            <div className="rounded-surface border border-emphasis/15 bg-emphasis/[0.06] px-4 py-3 text-base leading-7 break-words whitespace-pre-wrap">
              <MentionText text={sent} marks={sentMarks} />
            </div>
            <p
              className="flex items-center gap-1.5 text-sm text-muted-foreground"
              role="status"
              aria-live="polite"
            >
              <Spinner className="size-3.5" aria-hidden />
              {t(
                step === 'sending'
                  ? 'cockpit.conversation.draft.sending'
                  : 'cockpit.conversation.draft.starting',
              )}
            </p>
          </div>
        ) : (
          <div className="grid gap-1">
            <EmptyIntro chat mode={picked} />
            {project && (
              <p className="-mt-2 text-center text-xs text-muted-foreground">
                {t('cockpit.conversation.draft.inProject', { name: project.name })}
              </p>
            )}
          </div>
        )}
      </div>
      <div className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-2">
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!busy && (
          <Editor
            sessionId={draftParam(projectId)}
            workspaceId={null}
            onSend={onSend}
            notionDocs
            size="large"
            capsule={focus}
            placeholder={t(
              picked === 'ask' || picked === 'acceptEdits'
                ? 'cockpit.conversation.placeholder.chat'
                : 'cockpit.conversation.placeholder.task',
            )}
            tools={<ModeToggle mode={picked} onChange={setMode} />}
            suggest={{ mode: picked, onMode: setMode, contextPct: null, first: true }}
          />
        )}
      </div>
    </div>
  );
}
