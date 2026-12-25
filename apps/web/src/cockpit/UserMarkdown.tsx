import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { MentionText, type MentionTextMark } from '@/components/mention/MentionText';
import { cn } from '@/lib/utils';
import { renderUserMarkdown } from './userMarkdownHtml';
import '@/components/callouts.css';

/**
 * A sent message, shown as the markdown it is: code blocks, tables, lists and quotes look as they did in the composer.
 * Its mentions keep their chips: each one is a slot in the sanitized HTML that a portal fills with `MentionText`.
 */
export function UserMarkdown({
  text,
  marks,
  className,
}: {
  text: string;
  marks?: ReadonlyMap<string, MentionTextMark> | undefined;
  className?: string;
}) {
  const { i18n } = useTranslation();
  const lang = i18n.language;
  const names = useMemo(() => (marks?.size ? new Set(marks.keys()) : undefined), [marks]);
  const { html, tokens } = useMemo(
    () => renderUserMarkdown(text, names),
    // `lang` re-renders the callout labels.
    [text, names, lang],
  );
  const ref = useRef<HTMLDivElement>(null);
  const [slots, setSlots] = useState<HTMLElement[]>([]);
  useLayoutEffect(() => {
    setSlots([...(ref.current?.querySelectorAll<HTMLElement>('[data-mention-slot]') ?? [])]);
  }, [html]);
  return (
    <>
      <div ref={ref} className={cn('md', className)} dangerouslySetInnerHTML={{ __html: html }} />
      {slots.map((el) => {
        const token = tokens[Number(el.dataset.mentionSlot)];
        return token && el.isConnected
          ? createPortal(<MentionText text={token} marks={marks} />, el, el.dataset.mentionSlot)
          : null;
      })}
    </>
  );
}
