import { Extension, type Editor as TiptapEditor, type JSONContent } from '@tiptap/core';
import { TableKit } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import { Markdown } from '@tiptap/markdown';
import { Fragment, Slice } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import type { MentionInput } from '@/components/mention/mentionInput';
import type { MentionTextMark } from '@/components/mention/MentionText';
import { useFileMention, type FileMentionOptions } from '@/components/mention/useFileMention';
import { pathTokenAt } from '@/components/mention/mentionParse';
import { bindingNow, matchesCombo } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { CodeHighlight } from './codeHighlight';
import { chipify, prettyJsonBlocks, tidyMarkdown } from './markdown';
import { MentionNode, RichMarksContext } from './mentionNode';
import { planPaste } from './paste';

export interface RichFieldHandle {
  focus: () => void;
  /** Types an `@` at the caret and opens the list (the `@` button). */
  mention: () => void;
  /** Puts markdown at the caret (a dictated sentence, a suggested reply). */
  insert: (markdown: string) => void;
}

export interface RichFieldProps {
  /** The message as markdown. The field shows it rich and gives markdown back. */
  value: string;
  onChange: (markdown: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  /** Where `@` suggestions come from. Without it, `@` is plain text. */
  mention?: Omit<FileMentionOptions, 'ref' | 'value' | 'setValue' | 'input'> | undefined;
  /** Marks drawn on the message's images: their chips wear the colour, and `@red-1` in text becomes a chip. */
  marks?: ReadonlyMap<string, MentionTextMark> | undefined;
  /** ⌘/Ctrl+Enter. */
  onSubmit?: (() => void) | undefined;
  /** Plain Enter sends too (a one-line answer box). Shift+Enter still breaks the line. */
  enterSubmits?: boolean;
  onEscape?: (() => void) | undefined;
  /**
   * The composer-mode key (Shift+Tab by default, rebindable). It never fires in a list, a table or code, where the
   * key keeps its editing job.
   */
  onCycleMode?: (() => void) | undefined;
  /** Asked first on each key (a list the caller shows over the box): true when it handled the key. */
  onKeyDown?: ((e: KeyboardEvent) => boolean) | undefined;
  /** Files pasted into the box (screenshots, copied files). */
  onFiles?: ((files: File[]) => void) | undefined;
  /** After a paste: the pasted content as markdown, so the caller can offer to send a long one as a file. */
  onPasted?: ((markdown: string) => void) | undefined;
  disabled?: boolean;
  autoFocus?: boolean;
  /** The editable element's id (a `<label htmlFor>` points at it). */
  id?: string | undefined;
  /** Classes of the scrolling text area (padding, size, max height). */
  className?: string;
  dataTour?: string;
}

/** A `| a | b |` line turns into a table when Enter is pressed at its end. */
const PIPE_ROW = /^\s*\|(.+\|)+\s*$/;

/**
 * The rich message box of the Cockpit. It shows what the message will look like (code blocks, tables, lists, quotes,
 * chips for mentions) and speaks markdown in and out, so callers keep a string and the agent reads plain GFM.
 * ``` + space opens a code block, `- ` a list, `> ` a quote, a `| a | b |` line plus Enter a table. A paste from an IDE
 * becomes a code block, JSON a tidy json block, an Excel or Word table a table.
 */
export const RichField = forwardRef<RichFieldHandle, RichFieldProps>(
  function RichField(props, handle) {
    const {
      value,
      placeholder,
      ariaLabel,
      mention: mentionOptions,
      marks,
      disabled,
      autoFocus,
      className,
      dataTour,
      id,
    } = props;
    // The editor's handlers are made once: they read the latest props through this ref.
    const live = useRef(props);
    live.current = props;
    const emitted = useRef<string | null>(null);
    const markNames = useMemo(() => (marks?.size ? new Set(marks.keys()) : undefined), [marks]);
    const markNamesRef = useRef(markNames);
    markNamesRef.current = markNames;
    // Set once the mention hook exists; the key handler asks it first.
    const mentionKeys = useRef<((e: ReactKeyboardEvent<HTMLTextAreaElement>) => boolean) | null>(
      null,
    );

    const load = (editor: TiptapEditor, md: string) => {
      const json = editor.markdown?.parse(prettyJsonBlocks(md)) ?? { type: 'doc', content: [] };
      editor.commands.setContent(chipify(json, markNamesRef.current), { emitUpdate: false });
      emitted.current = md;
    };

    const editor = useEditor(
      {
        immediatelyRender: true,
        shouldRerenderOnTransaction: false,
        editable: !disabled,
        autofocus: autoFocus ? 'end' : false,
        extensions: [
          StarterKit.configure({
            heading: { levels: [1, 2, 3, 4] },
            underline: false,
            trailingNode: false,
            link: { openOnClick: false, autolink: true },
            codeBlock: { HTMLAttributes: { class: 'rc-code', spellcheck: 'false' } },
          }),
          TableKit.configure({ table: { resizable: false } }),
          Placeholder.configure({ placeholder: () => live.current.placeholder ?? '' }),
          MentionNode,
          CodeHighlight,
          Markdown.configure({ markedOptions: { gfm: true, breaks: true } }),
          Keys.configure({ props: () => live.current }),
        ],
        editorProps: {
          attributes: {
            class: cn('rc-editor md ck-prose outline-none', className),
            'aria-multiline': 'true',
            ...(ariaLabel ? { 'aria-label': ariaLabel } : {}),
            ...(dataTour ? { 'data-tour': dataTour } : {}),
            ...(id ? { id } : {}),
          },
          handleKeyDown: (view, event) => {
            const fake = {
              key: event.key,
              shiftKey: event.shiftKey,
              metaKey: event.metaKey,
              ctrlKey: event.ctrlKey,
              altKey: event.altKey,
              nativeEvent: event,
              preventDefault: () => event.preventDefault(),
              stopPropagation: () => event.stopPropagation(),
            } as unknown as ReactKeyboardEvent<HTMLTextAreaElement>;
            if (live.current.onKeyDown?.(event)) return true;
            if (mentionKeys.current?.(fake)) return true;
            const cycle = live.current.onCycleMode;
            if (cycle && matchesCombo(event, bindingNow('cycleComposerMode'))) {
              const $from = view.state.selection.$from;
              let editing = !!$from.parent.type.spec.code;
              for (let d = $from.depth; d > 0 && !editing; d--) {
                const name = $from.node(d).type.name;
                if (name === 'listItem' || name === 'taskItem' || name === 'table') editing = true;
              }
              if (!editing) {
                event.preventDefault();
                cycle();
                return true;
              }
            }
            return false;
          },
          handlePaste: (view, event, slice) => {
            const p = live.current;
            const data = event.clipboardData;
            if (!data) return false;
            const files = [...data.files];
            if (files.length && p.onFiles) {
              p.onFiles(files);
              return true;
            }
            const ed = editorRef.current;
            if (!ed) return false;
            const plan = planPaste({
              text: data.getData('text/plain'),
              html: data.getData('text/html'),
              vscode: data.getData('vscode-editor-data'),
              inCode: view.state.selection.$from.parent.type.spec.code === true,
            });
            let pasted: JSONContent[];
            if (plan.kind === 'code') {
              pasted = [
                {
                  type: 'codeBlock',
                  attrs: { language: plan.language },
                  content: plan.text ? [{ type: 'text', text: plan.text }] : [],
                },
              ];
            } else if (plan.kind === 'markdown') {
              const doc = chipify(
                ed.markdown?.parse(plan.text) ?? { type: 'doc' },
                markNamesRef.current,
              );
              pasted = doc.content ?? [];
            } else {
              pasted = (slice.content.toJSON() as JSONContent[] | null) ?? [];
              queueMicrotask(() => reportPaste(ed, pasted));
              return false;
            }
            ed.chain().focus().insertContent(pasted).run();
            reportPaste(ed, pasted);
            return true;
          },
          // A table pasted from a spreadsheet has no header row: its first row becomes the header.
          transformPasted: (slice) => promoteFirstRow(slice),
        },
        onCreate: ({ editor: ed }) => {
          // Plain text goes out as typed: an agent should read `snake_case`, not `snake\_case`, and `<T>`, not `&lt;T&gt;`.
          const manager = ed.markdown as unknown as {
            encodeTextForMarkdown?: (t: string) => string;
          };
          if (manager) manager.encodeTextForMarkdown = (t: string) => t;
          load(ed, live.current.value);
          if (autoFocus) ed.commands.focus('end');
        },
        onUpdate: ({ editor: ed }) => {
          const md = tidyMarkdown(ed.getMarkdown());
          emitted.current = md;
          live.current.onChange(md);
        },
        onSelectionUpdate: () => mentionSync.current?.(),
        onFocus: () => mentionSync.current?.(),
        onBlur: () => window.setTimeout(() => mentionSync.current?.(), 120),
      },
      [],
    );
    const editorRef = useRef<TiptapEditor | null>(editor);
    editorRef.current = editor;

    const reportPaste = (ed: TiptapEditor, content: JSONContent[]) => {
      const onPasted = live.current.onPasted;
      if (!onPasted || content.length === 0 || !ed.markdown) return;
      onPasted(tidyMarkdown(ed.markdown.serialize({ type: 'doc', content })));
    };

    // A value from outside (a cleared box after Send, a restored draft, a suggested reply) replaces the content.
    useEffect(() => {
      if (!editor || editor.isDestroyed || value === emitted.current) return;
      load(editor, value);
      editor.commands.focus('end');
      // `load` reads refs only.
    }, [value, editor]);
    useEffect(() => {
      editor?.setEditable(!disabled);
    }, [editor, disabled]);
    // The placeholder is read on each redraw: a new one (the mode changed) needs one.
    useEffect(() => {
      if (editor && !editor.isDestroyed)
        editor.view.dispatch(editor.state.tr.setMeta('rcPlaceholder', placeholder));
    }, [editor, placeholder]);

    // The `@` list reads the paragraph under the caret; each leaf (a chip, a line break) is one character.
    const input = useMemo<MentionInput>(
      () => ({
        read: () => {
          const ed = editorRef.current;
          if (!ed || !ed.isFocused) return null;
          const { selection } = ed.state;
          if (!selection.empty) return null;
          const $from = selection.$from;
          if ($from.parent.type.spec.code || ed.isActive('code')) return null;
          const text = $from.parent.textBetween(0, $from.parentOffset, undefined, (leaf) =>
            leaf.type.name === 'hardBreak' ? '\n' : '\uFFFC',
          );
          return { text, caret: text.length };
        },
        replace: (from, to, text, chip) => {
          const ed = editorRef.current;
          if (!ed) return;
          const start = ed.state.selection.$from.start();
          const content: JSONContent[] = chip
            ? [
                { type: 'mention', attrs: { token: chip } },
                ...(text.endsWith(' ') ? [{ type: 'text', text: ' ' }] : []),
              ]
            : [{ type: 'text', text }];
          ed.chain()
            .focus()
            .insertContentAt({ from: start + from, to: start + to }, content)
            .run();
        },
        chipAt: (from) => {
          const ed = editorRef.current;
          if (!ed || ed.isDestroyed) return;
          const $from = ed.state.selection.$from;
          if ($from.parent.type.spec.code) return;
          const text = $from.parent.textBetween(0, $from.parent.content.size, undefined, (leaf) =>
            leaf.type.name === 'hardBreak' ? '\n' : '\uFFFC',
          );
          const token = pathTokenAt(text, from);
          if (!token) return;
          const start = $from.start();
          ed.chain()
            .insertContentAt(
              { from: start + from, to: start + from + token.length },
              [{ type: 'mention', attrs: { token } }],
              { updateSelection: false },
            )
            .run();
        },
        point: (index) => {
          const ed = editorRef.current;
          if (!ed) return null;
          const pos = ed.state.selection.$from.start() + index;
          try {
            const c = ed.view.coordsAtPos(Math.min(pos, ed.state.doc.content.size));
            return {
              x: c.left,
              top: c.top,
              height: c.bottom - c.top,
              box: ed.view.dom.getBoundingClientRect(),
            };
          } catch {
            return null;
          }
        },
        element: () => mountedDom(editorRef.current),
      }),
      [],
    );
    const m = useFileMention({
      ...(mentionOptions ?? {}),
      disabled: disabled || !mentionOptions || mentionOptions.disabled,
      ref: NO_TEXTAREA,
      input,
      value,
      setValue: () => undefined,
    });
    mentionKeys.current = m.onKeyDown;
    const mentionSync = useRef<(() => void) | null>(null);
    mentionSync.current = m.sync;

    // The combobox wiring of the `@` list, on the editable element.
    useEffect(() => {
      const dom = mountedDom(editor);
      if (!dom || !mentionOptions) return;
      const p = m.inputProps;
      dom.setAttribute('role', p.role);
      dom.setAttribute('aria-autocomplete', p['aria-autocomplete']);
      dom.setAttribute('aria-expanded', String(p['aria-expanded']));
      for (const [k, v] of [
        ['aria-controls', p['aria-controls']],
        ['aria-activedescendant', p['aria-activedescendant']],
      ] as const) {
        if (v) dom.setAttribute(k, v);
        else dom.removeAttribute(k);
      }
    });

    useImperativeHandle(handle, () => ({
      focus: () => editorRef.current?.commands.focus(),
      mention: m.openFromButton,
      insert: (md) => {
        const ed = editorRef.current;
        if (!ed) return;
        const doc = chipify(ed.markdown?.parse(md) ?? { type: 'doc' }, markNamesRef.current);
        ed.chain()
          .focus()
          .insertContent(doc.content ?? [])
          .run();
      },
    }));

    return (
      <RichMarksContext.Provider value={marks}>
        <EditorContent editor={editor} className="rc-field min-w-0" />
        {mentionOptions && m.menu}
      </RichMarksContext.Provider>
    );
  },
);

const NO_TEXTAREA = { current: null };

/**
 * The editable element, or null while the editor is not mounted. Before mount (and after destroy) tiptap's
 * `editor.view` is a stand-in that throws on `dom`; `isDestroyed` is true in both cases.
 */
const mountedDom = (ed: TiptapEditor | null | undefined): HTMLElement | null =>
  ed && !ed.isDestroyed ? ed.view.dom : null;

/** ⌘/Ctrl+Enter sends, Esc cancels, and Enter at the end of a `| a | b |` line makes a table. */
const Keys = Extension.create<{ props: () => RichFieldProps | null }>({
  name: 'rcKeys',
  priority: 1000,
  addOptions() {
    return { props: () => null };
  },
  addKeyboardShortcuts() {
    const props = () => this.options.props();
    return {
      'Mod-Enter': () => {
        const p = props();
        if (!p?.onSubmit) return false;
        p.onSubmit();
        return true;
      },
      Escape: () => {
        const p = props();
        if (!p?.onEscape) return false;
        p.onEscape();
        return true;
      },
      Enter: ({ editor }) => {
        const { $from, empty } = editor.state.selection;
        if (
          empty &&
          $from.parent.type.name === 'paragraph' &&
          $from.parentOffset === $from.parent.content.size
        ) {
          const line = $from.parent.textContent;
          if (PIPE_ROW.test(line) && !editor.isActive('table')) {
            const cells = line
              .trim()
              .slice(1, -1)
              .split('|')
              .map((c) => c.trim());
            const head = cells.map((c) => ({
              type: 'tableHeader',
              content: [{ type: 'paragraph', content: c ? [{ type: 'text', text: c }] : [] }],
            }));
            const body = cells.map(() => ({ type: 'tableCell', content: [{ type: 'paragraph' }] }));
            const from = $from.before();
            const to = $from.after();
            editor
              .chain()
              .insertContentAt({ from, to }, [
                {
                  type: 'table',
                  content: [
                    { type: 'tableRow', content: head },
                    { type: 'tableRow', content: body },
                  ],
                },
                { type: 'paragraph' },
              ])
              .run();
            // The caret goes to the first body cell.
            const tr = editor.state.tr;
            let target = -1;
            editor.state.doc.nodesBetween(from, editor.state.doc.content.size, (n, pos) => {
              if (target < 0 && n.type.name === 'tableCell') target = pos + 2;
              return target < 0;
            });
            if (target > 0)
              editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, target)));
            return true;
          }
        }
        const p = props();
        if (
          p?.enterSubmits &&
          p.onSubmit &&
          !$from.parent.type.spec.code &&
          !editor.isActive('table')
        ) {
          p.onSubmit();
          return true;
        }
        return false;
      },
    };
  },
});

/** A pasted table without header cells gets its first row as headers (GFM tables need one). */
function promoteFirstRow(slice: Slice): Slice {
  const json = slice.content.toJSON() as JSONContent[] | null;
  if (!json) return slice;
  let changed = false;
  const walk = (n: JSONContent): JSONContent => {
    if (n.type === 'table' && n.content?.length) {
      const [first, ...rest] = n.content;
      if (first && first.content?.every((c) => c.type === 'tableCell')) {
        changed = true;
        return {
          ...n,
          content: [
            { ...first, content: first.content.map((c) => ({ ...c, type: 'tableHeader' })) },
            ...rest,
          ],
        };
      }
      return n;
    }
    return n.content ? { ...n, content: n.content.map(walk) } : n;
  };
  const next = json.map(walk);
  if (!changed) return slice;
  try {
    const schema = slice.content.firstChild?.type.schema;
    if (!schema) return slice;
    const nodes = next.map((j) => schema.nodeFromJSON(j));
    return new Slice(Fragment.from(nodes), slice.openStart, slice.openEnd);
  } catch {
    return slice;
  }
}
