import { FileText, ImagePlus, Paperclip, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { UPLOAD_IMAGE_TYPES } from '@relay/shared';
import { ImagePreview } from '@/cockpit/ImagePreview';
import { allMarks, nextMarkId, type Mark } from '@/cockpit/marks';
import { Button } from '@/components/ui/button';
import type { ImageAttach } from './useImageAttach';

/** An image already saved (editing a finding): shown with the new ones, removable. */
export interface KeptImage {
  id: string;
  name: string;
  src: string | null;
  /** Its marks, when the strip is `markable`. */
  marks?: readonly Mark[];
}

/**
 * The dashed image box of Test Bench → Log finding: hint, "Add images", thumbnails with remove, errors. `children`
 * goes under the thumbnails (a note such as "older images were cleaned up"). A thumbnail opens the image large;
 * `markable` lets marks be drawn on it there (names unique across all the strip's images).
 */
export function ImageStrip({
  attach,
  kept = [],
  onRemoveKept,
  onKeptMarks,
  markable = false,
  disabled = false,
  hint,
  children,
}: {
  attach: ImageAttach;
  kept?: readonly KeptImage[];
  onRemoveKept?: (id: string) => void;
  /** New marks on a kept image (`markable`). */
  onKeptMarks?: (id: string, marks: Mark[]) => void;
  markable?: boolean;
  disabled?: boolean;
  /** Default: "Paste, drop or add up to N images". */
  hint?: string;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  /** The image shown large: a kept one (`kept:<id>`) or a new one (its file id). */
  const [open, setOpen] = useState<string | null>(null);
  const keptOpen = open?.startsWith('kept:') ? kept.find((k) => `kept:${k.id}` === open) : null;
  const fileOpen = keptOpen ? null : attach.files.find((f) => f.id === open);
  const every = [...kept.flatMap((k) => k.marks ?? []), ...allMarks(attach.files)];
  const nextId = (c: Mark['color']) => nextMarkId(every, c, t(`cockpit.marks.color.${c}`));
  const shown = keptOpen
    ? {
        src: keptOpen.src,
        name: keptOpen.name,
        marks: keptOpen.marks ?? [],
        onChange: (m: Mark[]) => onKeptMarks?.(keptOpen.id, m),
      }
    : fileOpen
      ? {
          src: fileOpen.preview,
          name: fileOpen.file.name || t('shell.upload.pastedImage'),
          marks: fileOpen.marks ?? [],
          onChange: (m: Mark[]) => attach.setMarks(fileOpen.id, m),
        }
      : null;
  return (
    <div className="grid gap-2 rounded-surface border border-dashed border-hairline px-3 py-2">
      <div className="flex items-center gap-2">
        {attach.anyFile ? (
          <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        ) : (
          <ImagePlus className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        )}
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">
          {hint ??
            (attach.anyFile
              ? t('shell.upload.anyFilesHint', { count: attach.max })
              : t('testBench.findingDialog.imagesHint', { count: attach.max }))}
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 text-xs"
          disabled={disabled || attach.room <= 0}
          onClick={attach.openPicker}
        >
          {attach.anyFile ? t('shell.upload.addFiles') : t('testBench.findingDialog.addImages')}
        </Button>
        <input
          ref={attach.picker}
          type="file"
          multiple
          {...(attach.anyFile ? {} : { accept: UPLOAD_IMAGE_TYPES.join(',') })}
          className="hidden"
          onChange={(e) => {
            if (e.target.files) attach.add(e.target.files);
            e.target.value = '';
          }}
        />
      </div>
      {(kept.length > 0 || attach.files.length > 0) && (
        <ul className="flex flex-wrap gap-2">
          {kept.map((img) => (
            <Thumb
              key={img.id}
              src={img.src}
              name={img.name}
              marks={img.marks?.length ?? 0}
              disabled={disabled}
              onOpen={() => setOpen(`kept:${img.id}`)}
              onRemove={() => onRemoveKept?.(img.id)}
            />
          ))}
          {attach.files.map((f) => (
            <Thumb
              key={f.id}
              src={f.preview}
              name={
                f.file.name ||
                (f.preview ? t('shell.upload.pastedImage') : t('shell.upload.pastedFile'))
              }
              marks={f.marks?.length ?? 0}
              disabled={disabled}
              {...(f.preview ? { onOpen: () => setOpen(f.id) } : {})}
              onRemove={() => attach.remove(f.id)}
            />
          ))}
        </ul>
      )}
      {children}
      {attach.error && <p className="text-xs text-destructive">{attach.error}</p>}
      <ImagePreview
        open={!!shown}
        onOpenChange={(o) => !o && setOpen(null)}
        src={shown?.src ?? null}
        name={shown?.name ?? ''}
        marking={
          shown && markable && !disabled
            ? { marks: shown.marks, onChange: shown.onChange, nextId }
            : undefined
        }
      />
    </div>
  );
}

export function Thumb({
  src,
  name,
  disabled,
  onRemove,
  onOpen,
  marks = 0,
}: {
  src: string | null;
  name: string;
  disabled: boolean;
  onRemove: () => void;
  /** Shows the image large. */
  onOpen?: () => void;
  /** Marks drawn on it: a small count on the corner. */
  marks?: number;
}) {
  const { t } = useTranslation();
  return (
    <li className="relative">
      {src && onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          aria-label={t('shell.upload.openImage', { name })}
          title={name}
          className="block rounded-control focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <img
            src={src}
            alt={name}
            className="size-16 rounded-control border border-hairline object-cover hover:border-foreground"
          />
        </button>
      ) : src ? (
        <img
          src={src}
          alt={name}
          title={name}
          className="size-16 rounded-control border border-hairline object-cover"
        />
      ) : (
        <span
          title={name}
          className="grid size-16 place-items-center content-center gap-1 rounded-control border border-hairline p-1 text-center text-2xs"
        >
          <FileText className="size-4 text-muted-foreground" aria-hidden />
          <span className="line-clamp-2 w-full [overflow-wrap:anywhere]">{name}</span>
        </span>
      )}
      <button
        type="button"
        aria-label={
          src
            ? t('testBench.findingDialog.removeImage', { name })
            : t('shell.upload.removeFile', { name })
        }
        className="absolute -top-1.5 -right-1.5 rounded-full border border-hairline bg-background p-0.5 text-muted-foreground hover:text-foreground"
        disabled={disabled}
        onClick={onRemove}
      >
        <X className="size-3" aria-hidden />
      </button>
      {marks > 0 && (
        <span
          className="pointer-events-none absolute right-1 bottom-1 rounded-full bg-background/90 px-1.5 text-2xs font-medium tabular-nums shadow-sm"
          title={t('shell.upload.marks', { count: marks })}
        >
          {marks}
        </span>
      )}
    </li>
  );
}
