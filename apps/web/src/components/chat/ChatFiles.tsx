import { FileText, PenLine } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatFileRef } from '@relay/shared';
import { ImagePreview } from '@/cockpit/ImagePreview';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/loading';
import { chatFileAsFile, chatFileUrl } from '@/lib/chatFilesApi';
import { cn } from '@/lib/utils';
import { useMarkAgainStore } from './markAgainScope';

/**
 * The files sent with a chat message: image thumbnails that open large (with "Mark again" inside a `MarkAgainScope`),
 * and text-file chips that open the saved file.
 * `open` / `onOpen`: the image shown large, when the message owns it (so its mark chips can open the marked copy).
 */
export function ChatFiles({
  files,
  className,
  open: openProp,
  onOpen,
}: {
  files: readonly ChatFileRef[] | undefined;
  className?: string;
  open?: string | null;
  onOpen?: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  const [own, setOwn] = useState<string | null>(null);
  const open = openProp !== undefined ? openProp : own;
  const setOpen = onOpen ?? setOwn;
  const scope = useMarkAgainStore();
  const [busy, setBusy] = useState(false);
  if (!files?.length) return null;
  const shown = files.find((f) => f.id === open) ?? null;
  const markAgain = async (ref: ChatFileRef) => {
    if (!scope) return;
    setBusy(true);
    try {
      const file = await chatFileAsFile(ref);
      if (!file) return;
      scope.getState().push(file);
      setOpen(null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <ul className={cn('flex flex-wrap justify-end gap-1.5', className)}>
        {files.map((f) => (
          <li key={f.id}>
            <ChatFile file={f} onOpen={() => setOpen(f.id)} />
          </li>
        ))}
      </ul>
      <ImagePreview
        open={shown !== null}
        onOpenChange={(o) => !o && setOpen(null)}
        src={shown ? chatFileUrl(shown.id) : null}
        name={shown?.name ?? ''}
        actions={
          shown &&
          scope && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void markAgain(shown)}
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

function ChatFile({ file, onOpen }: { file: ChatFileRef; onOpen: () => void }) {
  const { t } = useTranslation();
  const [gone, setGone] = useState(false);
  const title = gone ? `${file.name} · ${t('chatInput.fileGone')}` : file.name;
  if (file.kind === 'image' && !gone) {
    return (
      <button
        type="button"
        onClick={onOpen}
        title={title}
        aria-label={t('chatInput.openFile', { name: file.name })}
        className="block rounded-control focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <img
          src={chatFileUrl(file.id)}
          alt={file.name}
          loading="lazy"
          onError={() => setGone(true)}
          className="size-16 rounded-control border border-hairline object-cover transition-transform hover:scale-[1.03]"
        />
      </button>
    );
  }
  const chip = (
    <>
      <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="max-w-40 truncate">{file.name}</span>
    </>
  );
  const cls =
    'inline-flex h-7 items-center gap-1.5 rounded-control border border-hairline bg-background/70 px-2 text-xs';
  return gone ? (
    <span className={cn(cls, 'opacity-60')} title={title}>
      {chip}
    </span>
  ) : (
    <a
      href={chatFileUrl(file.id)}
      target="_blank"
      rel="noreferrer"
      title={title}
      aria-label={t('chatInput.openFile', { name: file.name })}
      className={cn(cls, 'hover:bg-accent')}
    >
      {chip}
    </a>
  );
}
