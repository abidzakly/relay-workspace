import { useRef, useState, type ClipboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { FINDING_IMAGES_MAX, UPLOAD_IMAGE_TYPES } from '@relay/shared';
import { useDropzone } from '@/components/dropzone/useDropzone';
import {
  ATTACH_FILE_MAX_BYTES,
  addFiles,
  removeFile,
  revokePreviews,
  useRevokeOnUnmount,
  type AttachFile,
} from '@/cockpit/attachments';
import type { Mark } from '@/cockpit/marks';

export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Images for an instruction box, as in Test Bench → Log finding: the picker, paste and drag-and-drop, at most `max`
 * (counting `used`, images already kept). Spread `bind` and `onPaste` on the area that takes drops.
 * `anyFile`: any file instead (Markdown, PDF, logs…), for boxes whose files only go to an agent (the Cockpit chat);
 * the limits are then those of `addFiles` (5 MB each).
 */
export function useImageAttach(
  opts: { max?: number; used?: number; disabled?: boolean; anyFile?: boolean } = {},
) {
  const anyFile = opts.anyFile ?? false;
  const { t } = useTranslation();
  const max = opts.max ?? FINDING_IMAGES_MAX;
  const [files, setFiles] = useState<AttachFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  useRevokeOnUnmount(files);
  const room = max - (opts.used ?? 0) - files.length;

  /** Returns the files actually added (the rest are over a limit, and `error` says why). */
  const add = (list: Iterable<File>): AttachFile[] => {
    const all = [...list];
    const images = anyFile ? all : all.filter((f) => f.type.startsWith('image/'));
    const notImage = anyFile ? undefined : all.find((f) => !f.type.startsWith('image/'));
    const r = addFiles(files, images.slice(0, Math.max(0, room)));
    setFiles(r.files);
    setError(
      notImage
        ? t('testBench.findingDialog.notImage', { name: notImage.name })
        : images.length > room
          ? t('shell.upload.tooManyFiles', { count: max })
          : r.error,
    );
    return r.files.filter((f) => !files.includes(f));
  };
  const onPaste = (e: ClipboardEvent) => {
    const list = [...e.clipboardData.files];
    if (list.length === 0) return;
    e.preventDefault();
    add(list);
  };
  const dz = useDropzone(
    {
      ...(anyFile ? {} : { accept: UPLOAD_IMAGE_TYPES, acceptLabel: 'PNG, JPEG, GIF, WebP' }),
      maxFiles: room,
      maxBytes: anyFile ? ATTACH_FILE_MAX_BYTES : IMAGE_MAX_BYTES,
      ...(opts.disabled ? { disabled: true } : {}),
    },
    add,
    setError,
  );

  return {
    anyFile,
    files,
    max,
    room,
    error,
    setError,
    add,
    remove: (id: string) => setFiles((cur) => removeFile(cur, id)),
    /** The marks drawn on one image (`cockpit/marks.ts`). */
    setMarks: (id: string, marks: Mark[]) =>
      setFiles((cur) => cur.map((f) => (f.id === id ? { ...f, marks } : f))),
    /** Drops every image (after a send). */
    clear: () =>
      setFiles((cur) => {
        revokePreviews(cur);
        return [];
      }),
    onPaste,
    drag: dz.drag,
    bind: dz.bind,
    picker,
    openPicker: () => picker.current?.click(),
  };
}

export type ImageAttach = ReturnType<typeof useImageAttach>;
