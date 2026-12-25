import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';

/** What an upload area takes. `accept` is like an input's: `.json`, `image/*`, `application/json`. */
export interface DropSpec {
  accept?: readonly string[];
  /** How many more files fit (counts what is already attached). */
  maxFiles?: number;
  maxBytes?: number;
  /** The accepted types in words, for the reasons ("JSON", "PNG, JPEG, GIF or WebP"). */
  acceptLabel?: string;
  disabled?: boolean;
}

/** One dragged file as the browser shows it before the drop: only its type, no name or size. */
export interface DragItem {
  type: string;
  ok: boolean;
}

/** What is being dragged over the area right now. */
export interface DragPreview {
  items: DragItem[];
  /** True when the drop would be turned down (a wrong type, or too many files). */
  rejected: boolean;
  reason: string | null;
}

const isMime = (a: string) => a.includes('/');

/** Before the drop only the MIME type is known (and often it is empty): an unknown type gets the benefit of the doubt. */
function typeOk(accept: readonly string[] | undefined, type: string): boolean {
  if (!accept?.length || !type) return true;
  const mimes = accept.filter(isMime);
  if (mimes.length === 0) return true;
  return mimes.some((a) => (a.endsWith('/*') ? type.startsWith(a.slice(0, -1)) : type === a));
}

/** After the drop the name is known too: an extension in `accept` or a matching type lets it in. */
function fileOk(accept: readonly string[] | undefined, f: File): boolean {
  if (!accept?.length) return true;
  const name = f.name.toLowerCase();
  if (accept.some((a) => !isMime(a) && name.endsWith(a.toLowerCase()))) return true;
  if (!f.type) return false;
  return accept
    .filter(isMime)
    .some((a) => (a.endsWith('/*') ? f.type.startsWith(a.slice(0, -1)) : f.type === a));
}

const hasFiles = (e: DragEvent) => [...e.dataTransfer.types].includes('Files');

/**
 * Drag-and-drop for one upload area: tracks what is dragged over it so `DropOverlay` can show accept or reject before
 * the drop, then hands over the files that fit and says why the rest did not. Paste and the click picker stay with the
 * area itself.
 */
export function useDropzone(
  spec: DropSpec,
  onFiles: (files: File[]) => void,
  onReject?: (reason: string) => void,
) {
  const { t } = useTranslation();
  const [drag, setDrag] = useState<DragPreview | null>(null);
  const latest = useRef({ spec, onFiles, onReject });
  latest.current = { spec, onFiles, onReject };

  const typesText = (s: DropSpec) => s.acceptLabel ?? t('shell.dropzone.thoseTypes');
  const tooMany = (s: DropSpec) =>
    s.maxFiles !== undefined && s.maxFiles <= 0
      ? t('shell.dropzone.full')
      : t('shell.dropzone.tooMany', { count: s.maxFiles ?? 0 });

  const preview = (e: DragEvent): DragPreview => {
    const s = latest.current.spec;
    const items = [...e.dataTransfer.items]
      .filter((i) => i.kind === 'file')
      .map((i) => ({ type: i.type, ok: typeOk(s.accept, i.type) }));
    const badType = items.some((i) => !i.ok);
    const over = s.maxFiles !== undefined && items.length > s.maxFiles;
    const reason = badType
      ? t('shell.dropzone.onlyTypes', { types: typesText(s) })
      : over
        ? tooMany(s)
        : null;
    return { items, rejected: reason !== null, reason };
  };

  // A drag that ends somewhere else (or is dropped outside the page, or on a nested area) never sends this area a leave.
  useEffect(() => {
    if (!drag) return;
    const clear = () => setDrag(null);
    // Capture: a nested area's drop stops the event before it bubbles up, and the outer area must still clear.
    window.addEventListener('dragend', clear, true);
    window.addEventListener('drop', clear, true);
    return () => {
      window.removeEventListener('dragend', clear, true);
      window.removeEventListener('drop', clear, true);
    };
  }, [drag]);

  const onDragEnter = (e: DragEvent<HTMLElement>) => {
    if (latest.current.spec.disabled || !hasFiles(e)) return;
    e.preventDefault();
    setDrag(preview(e));
  };
  const onDragOver = (e: DragEvent<HTMLElement>) => {
    if (latest.current.spec.disabled || !hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!drag) setDrag(preview(e));
  };
  const onDragLeave = (e: DragEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(null);
  };
  const onDrop = (e: DragEvent<HTMLElement>) => {
    if (latest.current.spec.disabled || !hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    setDrag(null);
    const { spec: s, onFiles: take, onReject: refuse } = latest.current;
    const all = [...e.dataTransfer.files];
    const problems: string[] = [];
    let ok = all.filter((f) => {
      if (!fileOk(s.accept, f)) {
        problems.push(
          t('shell.dropzone.notAccepted', { name: f.name || '…', types: typesText(s) }),
        );
        return false;
      }
      if (s.maxBytes !== undefined && f.size > s.maxBytes) {
        problems.push(t('shell.dropzone.tooLarge', { name: f.name || '…' }));
        return false;
      }
      return true;
    });
    if (s.maxFiles !== undefined && ok.length > s.maxFiles) {
      ok = ok.slice(0, Math.max(0, s.maxFiles));
      problems.push(tooMany(s));
    }
    if (problems.length > 0) refuse?.(problems.join(' '));
    if (ok.length > 0) take(ok);
  };

  return {
    drag,
    bind: { onDragEnter, onDragOver, onDragLeave, onDrop },
    clear: useCallback(() => setDrag(null), []),
  };
}
