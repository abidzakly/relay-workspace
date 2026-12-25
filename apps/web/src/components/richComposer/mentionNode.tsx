import { mergeAttributes, Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { createContext, useContext } from 'react';
import { MentionText, type MentionTextMark } from '@/components/mention/MentionText';

/** The marks drawn on the message's images, so a `@red-1` chip wears its colour. */
export const RichMarksContext = createContext<ReadonlyMap<string, MentionTextMark> | undefined>(
  undefined,
);

function MentionChip({ node }: ReactNodeViewProps) {
  const marks = useContext(RichMarksContext);
  const token = String(node.attrs.token ?? '');
  return (
    <NodeViewWrapper as="span" className="rc-mention" data-drag-handle="">
      <MentionText text={token} marks={marks} />
    </NodeViewWrapper>
  );
}

/**
 * A mention picked from the `@` list (a file, an MR, a Notion doc, a mark): one chip that is deleted in one go. In the
 * markdown it is its token, exactly as the textarea wrote it, so nothing on the server changes.
 */
export const MentionNode = Node.create({
  name: 'mention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return { token: { default: '' } };
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-mention-token]',
        getAttrs: (el) => ({ token: (el as HTMLElement).dataset.mentionToken ?? '' }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, { 'data-mention-token': node.attrs.token }),
      String(node.attrs.token),
    ];
  },

  renderText: ({ node }) => String(node.attrs.token),

  renderMarkdown: (node) => String(node.attrs?.token ?? ''),

  addNodeView() {
    return ReactNodeViewRenderer(MentionChip, { as: 'span' });
  },
});
