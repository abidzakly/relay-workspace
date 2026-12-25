import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  type ComponentProps,
  type KeyboardEvent,
} from 'react';
import { applyEdit } from '@/lib/composerEdit';
import { cn } from '@/lib/utils';
import { MentionMarks } from './MentionMarks';
import { splitMentions } from './mentionParse';
import { useFileMention, type FileMentionOptions } from './useFileMention';

export interface MentionFieldHandle {
  /** Types an `@` at the caret and opens the list (the `@` button). */
  mention: () => void;
  focus: () => void;
  /** Types `text` at the caret (or over the selection), keeping undo. */
  insert: (text: string) => void;
}

type Props = Omit<ComponentProps<'textarea'>, 'value' | 'onChange' | 'ref'> & {
  value: string;
  onValueChange: (v: string) => void;
  /** Where suggestions come from (no `ref`/`value`/`setValue`: the field owns those). */
  mention: Omit<FileMentionOptions, 'ref' | 'value' | 'setValue'>;
  /** Classes of the outer box (background, border radius). The textarea itself stays transparent. */
  boxClassName?: string;
  /** The textarea grows with its text (`rows` = the least); a `max-h-*` in `className` caps it, then it scrolls. */
  autoGrow?: boolean;
  /** Marks drawn on attached images (name → colour hex): their `@name` is painted in the mark's colour. */
  marks?: ReadonlyMap<string, string>;
};

/** Same box metrics for the textarea and the highlight layer behind it: they must wrap identically. */
const METRICS = 'px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap break-words';

/**
 * A textarea with `@` file mentions: the suggestion list, and every `@path` painted as a soft pill on a layer behind
 * the (transparent) text, so the sentence stays plain text. A path Relay does not know gets a dashed underline.
 */
export const MentionField = forwardRef<MentionFieldHandle, Props>(function MentionField(
  {
    value,
    onValueChange,
    mention,
    boxClassName,
    autoGrow,
    marks,
    className,
    onKeyDown,
    onScroll,
    ...rest
  },
  handle,
) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const layer = useRef<HTMLDivElement>(null);

  const fit = () => {
    const el = ref.current;
    if (!autoGrow || !el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  };
  useLayoutEffect(fit, [value, autoGrow]);
  useEffect(() => {
    if (!autoGrow) return;
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
    // `fit` reads only refs and `autoGrow`.
  }, [autoGrow]);
  const m = useFileMention({ ...mention, ref, value, setValue: onValueChange });

  useImperativeHandle(handle, () => ({
    mention: m.openFromButton,
    focus: () => ref.current?.focus(),
    insert: (text) => {
      const el = ref.current;
      if (!el) return onValueChange(value + text);
      const from = el.selectionStart;
      const to = el.selectionEnd;
      const at = from + text.length;
      applyEdit(el, { from, to, text, selStart: at, selEnd: at }, onValueChange);
    },
  }));

  const known = useMemo(
    () =>
      new Set([
        ...(mention.attached ?? []),
        ...(mention.changed ?? []).map((c) => c.path),
        ...(mention.repo ?? []),
      ]),
    [mention.attached, mention.changed, mention.repo],
  );
  const markNames = useMemo(() => (marks ? new Set(marks.keys()) : undefined), [marks]);
  const pieces = useMemo(() => splitMentions(value, markNames), [value, markNames]);

  return (
    <div
      className={cn(
        'relative min-w-0 flex-1 rounded-control border border-input bg-card/60 transition-[border-color,box-shadow] duration-150 focus-within:border-foreground focus-within:ring-1 focus-within:ring-ring',
        boxClassName,
      )}
    >
      <div
        ref={layer}
        aria-hidden
        className={cn(
          'pointer-events-none absolute inset-0 overflow-hidden text-transparent select-none',
          METRICS,
        )}
      >
        <MentionMarks pieces={pieces} known={known} mention={mention} marks={marks} />
        {/* A trailing newline needs a character after it to take up its line. */}
        {value.endsWith('\n') && ' '}
      </div>
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        onKeyDown={(e: KeyboardEvent<HTMLTextAreaElement>) => {
          if (m.onKeyDown(e)) return;
          onKeyDown?.(e);
        }}
        onScroll={(e) => {
          if (layer.current) layer.current.scrollTop = e.currentTarget.scrollTop;
          onScroll?.(e);
        }}
        {...rest}
        {...m.inputProps}
        onBlur={(e) => {
          m.inputProps.onBlur();
          rest.onBlur?.(e);
        }}
        className={cn(
          // No scrollbar: it would narrow the text and the highlight layer behind it would wrap differently.
          'relative block w-full resize-none bg-transparent outline-none [scrollbar-width:none] placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50',
          METRICS,
          className,
        )}
      />
      {m.menu}
    </div>
  );
});
