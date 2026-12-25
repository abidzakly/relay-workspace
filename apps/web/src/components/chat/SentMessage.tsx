import { useMemo, useState } from 'react';
import type { ChatFileRef } from '@relay/shared';
import { MARK_HEX, parseLegend, splitLegend } from '@/cockpit/marks';
import { attachToken } from '@/components/mention/mentionParse';
import { MentionText, type MentionTextMark } from '@/components/mention/MentionText';
import { cn } from '@/lib/utils';
import { ChatFiles } from './ChatFiles';

/**
 * A question sent in an AI chat (Ask AI, Code Review Explain, Create MR chat), as in the cockpit: the text as the user
 * wrote it (the marks' legend is for the AI and stays hidden), every mention as a chip (files, marks, MRs, branches,
 * Figma, people), then the files. A mark's chip opens the image's marked copy.
 */
export function SentMessage({
  text: raw,
  files,
  bubbleClassName,
}: {
  text: string;
  files: readonly ChatFileRef[] | undefined;
  bubbleClassName: string;
}) {
  const [viewing, setViewing] = useState<string | null>(null);
  const text = useMemo(() => splitLegend(raw).trimEnd(), [raw]);
  const marks = useMemo(() => {
    const out = new Map<string, MentionTextMark>();
    for (const m of parseLegend(raw)) {
      const copy = files?.find((f) => f.kind === 'image' && attachToken(f.name) === m.marked);
      out.set(m.id, {
        hex: MARK_HEX[m.color],
        onOpen: copy ? () => setViewing(copy.id) : undefined,
      });
    }
    return out;
  }, [raw, files]);
  return (
    <>
      <div className={cn('min-w-0', bubbleClassName)}>
        <p className="leading-relaxed break-words whitespace-pre-wrap">
          <MentionText text={text} marks={marks} />
        </p>
      </div>
      <ChatFiles files={files} open={viewing} onOpen={setViewing} />
    </>
  );
}
