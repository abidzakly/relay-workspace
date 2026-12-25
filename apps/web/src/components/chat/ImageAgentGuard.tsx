import { ImageOff } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AGENT_LABELS, agentReadsImages, type AgentKind } from '@relay/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import type { AttachFile } from '@/cockpit/attachments';
import { attachedImages } from '@/lib/chatFilesApi';

/** How a message with images goes out when the picked agent cannot see them. */
export interface ImageSendChoice {
  /** Images go by name only. */
  skipImages: boolean;
  /** "Continue with notes": the user's description of each image, to add under the message. */
  notes?: string;
  /** "Answer with Claude": this one answer comes from Claude. */
  agent?: AgentKind;
}

/** The picked agent cannot see images (null = Relay's automatic chain, which picks one that can). */
export const blindTo = (agent: AgentKind | null | undefined): boolean =>
  !!agent && !agentReadsImages(agent);

/** Under the box, once an image is attached and the picked agent cannot see it. */
export function ImageAgentHint({
  agent,
  files,
}: {
  agent: AgentKind | null | undefined;
  files: readonly AttachFile[];
}) {
  const { t } = useTranslation();
  if (!blindTo(agent) || attachedImages(files).length === 0) return null;
  return (
    <p className="flex items-start gap-1.5 text-xs text-warning">
      <ImageOff className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      {t('chatInput.noImagesHint', { agent: AGENT_LABELS[agent!] })}
    </p>
  );
}

/**
 * Send for an AI chat with files: when the picked agent cannot see images and the message has some, a dialog first
 * offers notes (a description per image), sending anyway (names only), Claude for this answer, or cancel.
 * Otherwise it sends at once, images skipped only when the agent cannot see earlier ones.
 */
export function useImageGuard(): {
  send: (
    agent: AgentKind | null | undefined,
    files: readonly AttachFile[],
    go: (c: ImageSendChoice) => void,
  ) => void;
  dialog: ReactNode;
} {
  const { t } = useTranslation();
  const [ask, setAsk] = useState<{
    agent: AgentKind;
    images: AttachFile[];
    go: (c: ImageSendChoice) => void;
  } | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const send = (
    agent: AgentKind | null | undefined,
    files: readonly AttachFile[],
    go: (c: ImageSendChoice) => void,
  ) => {
    const images = attachedImages(files);
    if (blindTo(agent) && images.length > 0) {
      setNotes({});
      setAsk({ agent: agent!, images, go });
      return;
    }
    go({ skipImages: blindTo(agent) });
  };

  const close = () => setAsk(null);
  const finish = (c: ImageSendChoice) => {
    const go = ask?.go;
    close();
    go?.(c);
  };
  const noted = ask?.images.filter((f) => notes[f.id]?.trim()) ?? [];
  const notesText = ask
    ? [
        t('chatInput.noImages.notesBlock'),
        ...noted.map(
          (f) => `- ${f.file.name || t('shell.upload.pastedImage')}: ${notes[f.id]!.trim()}`,
        ),
      ].join('\n')
    : '';

  const dialog = (
    <Dialog open={!!ask} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-lg">
        {ask && (
          <>
            <DialogHeader>
              <DialogTitle>
                {t('chatInput.noImages.title', { agent: AGENT_LABELS[ask.agent] })}
              </DialogTitle>
              <DialogDescription>
                {t('chatInput.noImages.body', {
                  count: ask.images.length,
                  agent: AGENT_LABELS[ask.agent],
                })}
              </DialogDescription>
            </DialogHeader>
            <div className="grid max-h-[50vh] gap-3 overflow-y-auto">
              {ask.images.map((f, i) => {
                const name = f.file.name || t('shell.upload.pastedImage');
                return (
                  <label key={f.id} className="flex items-start gap-3">
                    {f.preview && (
                      <img
                        src={f.preview}
                        alt={name}
                        className="size-16 shrink-0 rounded-control border border-hairline object-cover"
                      />
                    )}
                    <span className="grid min-w-0 flex-1 gap-1">
                      <span className="truncate text-xs font-medium text-muted-foreground">
                        {t('chatInput.noImages.notesLabel', { name })}
                      </span>
                      <Textarea
                        autoFocus={i === 0}
                        value={notes[f.id] ?? ''}
                        onChange={(e) => setNotes((n) => ({ ...n, [f.id]: e.target.value }))}
                        placeholder={t('chatInput.noImages.notesPlaceholder')}
                        maxLength={2000}
                        className="min-h-16"
                      />
                    </span>
                  </label>
                );
              })}
            </div>
            <DialogFooter className="flex-wrap gap-2">
              <Button type="button" variant="ghost" onClick={close}>
                {t('chatInput.noImages.cancel')}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => finish({ skipImages: false, agent: 'claude' })}
              >
                {t('chatInput.noImages.switchClaude')}
              </Button>
              <Button type="button" variant="outline" onClick={() => finish({ skipImages: true })}>
                {t('chatInput.noImages.anyway')}
              </Button>
              <Button
                type="button"
                disabled={noted.length === 0}
                onClick={() => finish({ skipImages: true, notes: notesText })}
              >
                {t('chatInput.noImages.withNotes')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
  return { send, dialog };
}
