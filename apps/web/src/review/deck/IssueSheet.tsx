import { AtSign, Bot, Copy, Save } from 'lucide-react';
import { SurfaceAgentSwitch } from '@/components/agent/SurfaceAgentSwitch';
import { useMemo, useRef, useState, type ClipboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { DeckHunk, DeckNote } from '@relay/shared';
import { DropOverlay } from '@/components/dropzone/DropOverlay';
import { useDropzone } from '@/components/dropzone/useDropzone';
import { MentionField, type MentionFieldHandle } from '@/components/mention/MentionField';
import { useWsMention } from '@/components/mention/useWsMention';
import { ATTACH_FILE_MAX_BYTES, addFiles, toAttachments } from '@/cockpit/attachments';
import { describeError } from '@/lib/api';
import { saveDeckAttachments } from '@/lib/deckApi';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { HunkView, lineNo } from './HunkView';
import { MicButton } from '@/components/MicButton';
import { Spinner } from '@/components/loading';

/**
 * "Bermasalah" (swipe up): tap the gutter to mark lines, write notes, then "Save for later" or
 * "Send to agent now" (request-change prompt → the workspace's agent session).
 * Notes take `@` file mentions; a dropped or pasted file (any type) is saved for the agent and lands as `@<path>` at the caret,
 * like dropping a file into a terminal. Rendered as a bottom sheet on phones.
 */
export function IssueSheet({
  hunk,
  open,
  onClose,
  onSave,
  canSend,
  sending,
  deckId,
  files,
}: {
  hunk: DeckHunk;
  open: boolean;
  onClose: () => void;
  onSave: (note: DeckNote, send: boolean) => void;
  canSend: boolean;
  sending: boolean;
  deckId: string;
  /** The deck's files: first in the `@` list. */
  files: readonly string[];
}) {
  const { t } = useTranslation();
  const [lines, setLines] = useState<Set<number>>(new Set());
  const [anchors, setAnchors] = useState<Map<number, string>>(new Map());
  const [text, setText] = useState('');
  const field = useRef<MentionFieldHandle>(null);
  const changed = useMemo(
    () => files.map((path) => ({ path, added: 0, removed: 0, status: 'modified' as const })),
    [files],
  );
  const mention = useWsMention(null, { changed });
  const [uploading, setUploading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  // Like a terminal drop: save the file where the agent can read it, then type its path as a mention.
  const addAttachments = async (list: Iterable<File>) => {
    const picked = [...list];
    if (picked.length === 0) return;
    const r = addFiles([], picked);
    setFileError(r.error);
    if (r.files.length === 0) return;
    setUploading(true);
    try {
      const { paths } = await saveDeckAttachments(deckId, await toAttachments(r.files));
      field.current?.insert(paths.map((p) => `@${p} `).join(''));
    } catch (e) {
      setFileError(describeError(e));
    } finally {
      for (const f of r.files) if (f.preview) URL.revokeObjectURL(f.preview);
      setUploading(false);
    }
  };
  const onPaste = (e: ClipboardEvent) => {
    const list = [...e.clipboardData.files];
    if (list.length === 0) return;
    e.preventDefault();
    void addAttachments(list);
  };
  const dz = useDropzone(
    {
      maxBytes: ATTACH_FILE_MAX_BYTES,
      ...(uploading ? { disabled: true } : {}),
    },
    (list) => void addAttachments(list),
    setFileError,
  );

  const save = (send: boolean) => {
    const sorted = [...lines].sort((a, b) => a - b);
    onSave(
      {
        id: crypto.randomUUID(),
        file: hunk.file,
        hunkId: hunk.id,
        lines: sorted,
        text: text.trim(),
        status: 'saved',
        anchorText: sorted.length ? (anchors.get(sorted[0]!) ?? null) : null,
        createdAt: Date.now(),
      },
      send,
    );
    setLines(new Set());
    setText('');
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent variant="sheet" className="max-h-[88dvh] p-4 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('deck.issue.title')}</DialogTitle>
          <DialogDescription className="truncate font-mono text-xs">{hunk.file}</DialogDescription>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">{t('deck.issue.tapLines')}</p>
        <HunkView
          path={hunk.file}
          text={hunk.text}
          selected={lines}
          className="max-h-[38dvh] overflow-y-auto"
          onLine={(l) => {
            const no = lineNo(l);
            if (!no || l.kind === 'del') return;
            setLines((prev) => {
              const next = new Set(prev);
              if (next.has(no)) next.delete(no);
              else next.add(no);
              return next;
            });
            setAnchors((prev) => new Map(prev).set(no, l.text));
          }}
        />
        <div className="relative grid gap-1.5 rounded-surface" onPaste={onPaste} {...dz.bind}>
          <DropOverlay
            drag={dz.drag}
            title={t('deck.issue.dropTitle')}
            hint={t('deck.issue.dropHint')}
          />
          <MentionField
            ref={field}
            value={text}
            onValueChange={setText}
            placeholder={t('deck.issue.placeholder')}
            aria-label={t('deck.issue.placeholder')}
            rows={4}
            className="min-h-24"
            maxLength={4000}
            mention={mention}
          />
          <div className="flex items-center gap-2">
            <MicButton
              onText={(spoken) => setText((prev) => (prev ? `${prev} ${spoken}` : spoken))}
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
            <span className="min-w-0 flex-1 text-2xs text-muted-foreground">
              {uploading ? (
                <span className="inline-flex items-center gap-1">
                  <Spinner className="size-3" aria-hidden /> {t('deck.issue.uploading')}
                </span>
              ) : (
                t('deck.issue.dropHint')
              )}
            </span>
          </div>
          {fileError && <p className="text-xs text-destructive">{fileError}</p>}
        </div>
        {text.trim() && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => save(false)} disabled={sending || uploading}>
              <Save className="size-4" /> {t('deck.issue.save')}
            </Button>
            <SurfaceAgentSwitch surface="deck" side="top" />
            <Button onClick={() => save(true)} disabled={sending || uploading}>
              {sending ? (
                <Spinner className="size-4" />
              ) : canSend ? (
                <Bot className="size-4" />
              ) : (
                <Copy className="size-4" />
              )}
              {canSend ? t('deck.issue.send') : t('deck.issue.prompt')}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
