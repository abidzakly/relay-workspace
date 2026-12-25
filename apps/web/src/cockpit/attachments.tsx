import { FileText, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { CardStartAttachment } from '@relay/shared';
import { attachToken } from '@/components/mention/mentionParse';
import { i18n } from '@/i18n';
import { toBase64 } from '@/lib/base64';
import type { Mark } from './marks';

/** Files the agent opens: Start with agent, Make more changes, and the Cockpit chat. */
export const ATTACH_FILES_MAX = 10;
export const ATTACH_FILE_MAX_BYTES = 5 * 1024 * 1024;

export interface AttachFile {
  id: string;
  file: File;
  /** Object URL for an image thumbnail. */
  preview: string | null;
  /** Marks drawn on the image before sending (`marks.ts`). */
  marks?: Mark[];
}

/** Adds files within the limits; `error` says what was left out (null when nothing). */
export function addFiles(
  current: readonly AttachFile[],
  list: Iterable<File>,
): { files: AttachFile[]; error: string | null } {
  const files = [...current];
  const problems: string[] = [];
  for (const file of list) {
    if (files.length >= ATTACH_FILES_MAX) {
      problems.push(i18n.t('shell.upload.tooManyFiles', { count: ATTACH_FILES_MAX }));
      break;
    }
    if (file.size > ATTACH_FILE_MAX_BYTES) {
      problems.push(
        i18n.t('shell.upload.fileOver5mb', {
          name: file.name || i18n.t('shell.upload.pastedFile'),
        }),
      );
      continue;
    }
    if (file.size === 0) continue;
    files.push({
      id: `${file.name}-${file.size}-${file.lastModified}-${Math.random()}`,
      file,
      preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
    });
  }
  return { files, error: problems.length > 0 ? problems.join(' ') : null };
}

/** Removes one file and releases its thumbnail. */
export function removeFile(files: readonly AttachFile[], id: string): AttachFile[] {
  const f = files.find((x) => x.id === id);
  if (f?.preview) URL.revokeObjectURL(f.preview);
  return files.filter((x) => x.id !== id);
}

export function revokePreviews(files: readonly AttachFile[]): void {
  for (const f of files) if (f.preview) URL.revokeObjectURL(f.preview);
}

/** Thumbnails are object URLs: released when the component holding `files` unmounts. */
export function useRevokeOnUnmount(files: readonly AttachFile[]): void {
  const latest = useRef(files);
  latest.current = files;
  useEffect(() => () => revokePreviews(latest.current), []);
}

/** The name a file is sent under (its `n`th place in the message). Pasted screenshots come without a useful name. */
export const attachName = (file: File, n: number): string =>
  file.name && file.name !== 'image.png' ? file.name : `pasted-${n + 1}.png`;

/** How the files of a message are `@`-mentioned: the names they are sent under, as one token each. */
export const attachedTokens = (files: readonly AttachFile[]): string[] =>
  files.map((f, n) => attachToken(attachName(f.file, n)));

/** The files as the API takes them. */
export async function toAttachments(files: readonly AttachFile[]): Promise<CardStartAttachment[]> {
  return Promise.all(
    files.map(async (f, n) => ({
      name: attachName(f.file, n),
      dataBase64: await toBase64(f.file),
    })),
  );
}

export const sizeLabel = (b: number) =>
  b >= 1024 * 1024
    ? `${(b / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(b / 1024))} KB`;

/**
 * One row per file: thumbnail or file icon, name, size, remove. With `onPreview`, an image's thumbnail opens it large
 * (where it can be marked); its marks are counted next to the name.
 */
export function AttachmentList({
  files,
  onRemove,
  onPreview,
  disabled,
}: {
  files: readonly AttachFile[];
  onRemove: (id: string) => void;
  onPreview?: (id: string) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  if (files.length === 0) return null;
  return (
    <ul className="grid gap-1">
      {files.map((f) => (
        <li
          key={f.id}
          className="flex items-center gap-2 border-t border-hairline pt-1 first:border-t-0 first:pt-0"
        >
          {f.preview && onPreview ? (
            <button
              type="button"
              onClick={() => onPreview(f.id)}
              aria-label={t('cockpit.marks.open', {
                name: f.file.name || t('shell.upload.pastedImage'),
              })}
              title={t('cockpit.marks.openHint')}
              className="shrink-0 rounded-control focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <img
                src={f.preview}
                alt=""
                className="size-10 rounded-control border border-hairline object-cover transition-transform hover:scale-105"
              />
            </button>
          ) : f.preview ? (
            <img
              src={f.preview}
              alt=""
              className="size-8 shrink-0 rounded-control border border-hairline object-cover"
            />
          ) : (
            <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <span className="min-w-0 flex-1 truncate text-xs">
            {f.file.name || t('shell.upload.pastedImage')}
          </span>
          {(f.marks?.length ?? 0) > 0 && (
            <span className="shrink-0 rounded-full bg-primary/10 px-1.5 text-2xs text-primary-ink">
              {t('cockpit.marks.count', { count: f.marks!.length })}
            </span>
          )}
          <span className="shrink-0 font-mono text-2xs text-muted-foreground">
            {sizeLabel(f.file.size)}
          </span>
          <button
            type="button"
            aria-label={t('shell.upload.removeFile', {
              name: f.file.name || t('shell.upload.pastedImage'),
            })}
            className="rounded-control p-1 text-muted-foreground hover:bg-accent/50 hover:text-foreground"
            disabled={disabled}
            onClick={() => onRemove(f.id)}
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}
