import type { RefObject } from 'react';
import { applyEdit } from '@/lib/composerEdit';
import { caretPoint } from './caret';

/**
 * What `useFileMention` needs from the box being typed in: the text the `@query` is read from, a way to put the pick
 * there, and where a character sits on screen. A textarea is one; the rich composer (`richComposer/RichField`) is
 * another, reading the paragraph under the caret.
 */
export interface MentionInput {
  /** The text before and around the caret, and the caret in it. Null when the box is not focused or a range is selected. */
  read(): { text: string; caret: number } | null;
  /**
   * Puts `text` over `[from, to)` of that text and leaves the caret after it. `chip`: the token to show as one chip
   * (a picked file, MR, doc), else null (a folder keeps the list open, so it stays text).
   */
  replace(from: number, to: number, text: string, chip: string | null): void;
  /**
   * Turns the `@path` token at `from` (in the text `read` gives) into a chip, without moving the caret. Used when the
   * list closes after a folder was picked. A textarea has no chips (its overlay already colours the token).
   */
  chipAt?(from: number): void;
  /** Where the character at `index` is on screen, and the box it is in (the list clamps to it). */
  point(index: number): { x: number; top: number; height: number; box: DOMRect } | null;
  /** The element the list is announced for (aria). */
  element(): HTMLElement | null;
}

/** A textarea as a `MentionInput`: edits go through the browser's own editing, so undo works. */
export function textareaInput(
  ref: RefObject<HTMLTextAreaElement | null>,
  setValue: (v: string) => void,
): MentionInput {
  return {
    read() {
      const el = ref.current;
      if (!el || document.activeElement !== el || el.selectionStart !== el.selectionEnd)
        return null;
      return { text: el.value, caret: el.selectionStart };
    },
    replace(from, to, text) {
      const el = ref.current;
      if (!el) return;
      const at = from + text.length;
      applyEdit(el, { from, to, text, selStart: at, selEnd: at }, setValue);
    },
    point(index) {
      const el = ref.current;
      if (!el) return null;
      return { ...caretPoint(el, index), box: el.getBoundingClientRect() };
    },
    element: () => ref.current,
  };
}
