import { useCallback, useMemo, useState, type CSSProperties } from 'react';
import type { DiffFile } from '@relay/shared';
import { DiffFileView, type CommentSlots, type DiffMode } from '@/review/DiffFile';
import { parseDiff, type Hunk } from '@/review/parseDiff';
import '@/review/review.css';

/** Read-only: comments belong to the full review. */
const NO_COMMENTS: CommentSlots = {
  canComment: false,
  renderThreads: () => null,
  renderComposer: () => null,
};

/** Inside the drawer the file headers stick to the top of the box, not below the app bar. */
const BOX_STYLE = { '--rv-top': '0px' } as CSSProperties;

function toggled(set: ReadonlySet<string>, path: string): Set<string> {
  const next = new Set(set);
  if (!next.delete(path)) next.add(path);
  return next;
}

/**
 * A few changed files drawn with the Code Reviewer's diff (highlighting, word diff), read-only. Used for one commit
 * and for a version comparison. Files start open when there are few of them, folded when there are many.
 */
export function DiffSlice({
  files,
  anchorPrefix,
  mode = 'inline',
  className,
  reveal,
}: {
  files: readonly DiffFile[];
  /** Unique per slice: file anchors must not clash with another slice in the drawer. */
  anchorPrefix: string;
  /** Inline (default) or side by side. */
  mode?: DiffMode;
  className?: string;
  /** Mount every line now, never folded (the code viewer scrolls to any line of a whole file). */
  reveal?: boolean;
}) {
  const parsed = useMemo(
    () => files.map((file) => ({ file, hunks: file.diff ? parseDiff(file.diff) : ([] as Hunk[]) })),
    [files],
  );
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(
    () => new Set(files.length > 6 ? files.map((f) => f.path) : []),
  );
  const [viewed, setViewed] = useState<ReadonlySet<string>>(() => new Set());
  const onToggle = useCallback((path: string) => setCollapsed((s) => toggled(s, path)), []);
  const onViewed = useCallback((path: string) => {
    setViewed((s) => toggled(s, path));
    setCollapsed((s) => new Set(s).add(path));
  }, []);
  return (
    <div className={`rv-root grid min-w-0 gap-2 ${className ?? ''}`} style={BOX_STYLE}>
      {parsed.map(({ file, hunks }) => (
        <DiffFileView
          key={file.path}
          anchorId={`${anchorPrefix}-${encodeURIComponent(file.path)}`}
          file={file}
          hunks={hunks}
          mode={mode}
          wrap
          collapsed={collapsed.has(file.path)}
          viewed={viewed.has(file.path)}
          onToggle={onToggle}
          onViewed={onViewed}
          threads={undefined}
          slots={NO_COMMENTS}
          {...(reveal ? { reveal } : {})}
        />
      ))}
    </div>
  );
}
