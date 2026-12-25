import { isLocalMention } from '@relay/shared';
import { cn } from '@/lib/utils';
import type { MentionPiece } from './mentionParse';
import { mrTone, type MentionMr } from './mrTone';
import type { MentionBranch, MentionFigma, MentionNotion } from './types';

/** The highlight of `!<iid>`: tinted by the MR's state; dashed when the repo's MRs are known and it is not one. */
function mrMark(
  iid: number,
  lookup: ReadonlyMap<number, MentionMr> | undefined,
  list: readonly MentionMr[] | undefined,
): string {
  const mr = lookup?.get(iid) ?? list?.find((m) => m.iid === iid);
  if (mr) return mrTone(mr).mark;
  if (!lookup?.size && !list)
    return 'bg-primary/15 shadow-[0_0_0_2px_color-mix(in_oklab,var(--primary)_15%,transparent)]';
  return 'bg-transparent underline decoration-muted-foreground/60 decoration-dashed underline-offset-4';
}

/** A mark's pill: a soft tint of its own colour (`hex`). */
export const markTint = (hex: string, pct = 20) => ({
  backgroundColor: `color-mix(in oklab, ${hex} ${pct}%, transparent)`,
  boxShadow: `0 0 0 2px color-mix(in oklab, ${hex} ${pct}%, transparent)`,
});

/**
 * The highlights behind a mention textarea: every token painted as a soft pill in transparent text, on a layer laid
 * out exactly like the textarea (the caller gives it the same box metrics). A token Relay does not know is underlined.
 */
export function MentionMarks({
  pieces,
  known,
  mention,
  marks,
}: {
  pieces: MentionPiece[];
  /** Paths Relay knows (changed files and the repo); empty = not loaded, every path counts as known. */
  known: ReadonlySet<string>;
  mention: {
    figma?: readonly MentionFigma[] | undefined;
    notion?: readonly MentionNotion[] | undefined;
    mrs?: readonly MentionMr[] | undefined;
    mrLookup?: ReadonlyMap<number, MentionMr> | undefined;
    branches?: readonly MentionBranch[] | undefined;
  };
  /** Marks drawn on the attached images: name → colour (hex). */
  marks?: ReadonlyMap<string, string> | undefined;
}) {
  return (
    <>
      {pieces.map((p, i) =>
        'text' in p ? (
          <span key={i}>{p.text}</span>
        ) : 'figma' in p ? (
          <mark
            key={i}
            className={cn(
              'rounded-[4px] text-transparent',
              mention.figma?.some((f) => f.label === p.figma)
                ? 'bg-accent shadow-[0_0_0_2px_var(--accent)]'
                : 'bg-transparent underline decoration-destructive/70 decoration-dashed underline-offset-4',
            )}
          >
            {p.raw}
          </mark>
        ) : 'notion' in p ? (
          <mark
            key={i}
            className={cn(
              'rounded-[4px] text-transparent',
              mention.notion?.some((f) => f.label === p.notion)
                ? 'bg-accent shadow-[0_0_0_2px_var(--accent)]'
                : 'bg-transparent underline decoration-destructive/70 decoration-dashed underline-offset-4',
            )}
          >
            {p.raw}
          </mark>
        ) : 'mr' in p ? (
          <mark
            key={i}
            className={cn(
              'rounded-[4px] text-transparent',
              mrMark(p.mr, mention.mrLookup, mention.mrs),
            )}
          >
            {p.raw}
          </mark>
        ) : 'branch' in p ? (
          <mark
            key={i}
            className={cn(
              'rounded-[4px] text-transparent',
              !mention.branches?.length || mention.branches.some((b) => b.name === p.branch)
                ? 'bg-success/15 shadow-[0_0_0_2px_color-mix(in_oklab,var(--success)_15%,transparent)]'
                : 'bg-transparent underline decoration-muted-foreground/60 decoration-dashed underline-offset-4',
            )}
          >
            {p.raw}
          </mark>
        ) : 'session' in p ? (
          <mark
            key={i}
            className="rounded-[4px] bg-emphasis/12 text-transparent shadow-[0_0_0_2px_color-mix(in_oklab,var(--emphasis)_12%,transparent)]"
          >
            {p.raw}
          </mark>
        ) : 'mark' in p ? (
          <mark
            key={i}
            className="rounded-[4px] text-transparent"
            style={markTint(marks?.get(p.mark) ?? 'var(--primary)')}
          >
            {p.raw}
          </mark>
        ) : 'person' in p ? (
          <mark
            key={i}
            className="rounded-[4px] bg-emphasis/12 text-transparent shadow-[0_0_0_2px_color-mix(in_oklab,var(--emphasis)_12%,transparent)]"
          >
            {p.raw}
          </mark>
        ) : (
          <mark
            key={i}
            className={cn(
              'rounded-[4px] text-transparent',
              known.has(p.path) || isLocalMention(p.path) || !known.size
                ? isLocalMention(p.path)
                  ? 'bg-warning/15 shadow-[0_0_0_2px_color-mix(in_oklab,var(--warning)_15%,transparent)]'
                  : 'bg-primary/12 shadow-[0_0_0_2px_color-mix(in_oklab,var(--primary)_12%,transparent)]'
                : 'bg-transparent underline decoration-muted-foreground/60 decoration-dashed underline-offset-4',
            )}
          >
            {p.raw}
          </mark>
        ),
      )}
    </>
  );
}
