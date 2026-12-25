import { isLocalMention } from '@relay/shared';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { AtSign, BookOpen, Bot, Frame, GitBranch, GitMerge } from 'lucide-react';
import { cn } from '@/lib/utils';
import { fileIcon } from './fileIcon';
import { baseName, splitMentions } from './mentionParse';
import { useMrMentionLookup } from './mrMentionContext';
import { mrTone } from './mrTone';

/**
 * Plain text with every `@path` shown as a file chip (icon + name, full path on hover), and `!<iid>` / `@mr:<iid>` as an
 * MR chip that wears the MR's state when a `MrMentionContext` knows it. For sent chat messages.
 */
/** A mark drawn on an image sent with the message: its colour, and how to open that image. */
export interface MentionTextMark {
  hex: string;
  onOpen?: (() => void) | undefined;
}

/** A session chip shows its title slug; the short id stays in the token (and the hover title). */
const sessionChipName = (label: string): string => (label.length > 9 ? label.slice(0, -9) : label);

export function MentionText({
  text,
  className,
  marks,
}: {
  text: string;
  className?: string;
  /** Marks of the message by name (`red-1`): shown as chips in their colour. */
  marks?: ReadonlyMap<string, MentionTextMark> | undefined;
}) {
  const { t } = useTranslation();
  const mrs = useMrMentionLookup();
  const names = useMemo(() => (marks?.size ? new Set(marks.keys()) : undefined), [marks]);
  return (
    <span className={className}>
      {splitMentions(text, names).map((p, i) => {
        if ('text' in p) return <span key={i}>{p.text}</span>;
        if ('mark' in p) {
          const mark = marks?.get(p.mark);
          const chip =
            'mx-px inline-flex max-w-full translate-y-[-1px] items-center gap-1 rounded-[6px] border border-hairline bg-card px-1.5 py-px align-middle font-mono text-[0.8em] leading-snug text-foreground';
          const body = (
            <>
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: mark?.hex }}
                aria-hidden
              />
              <span className="truncate">{p.mark}</span>
            </>
          );
          return mark?.onOpen ? (
            <button
              key={i}
              type="button"
              onClick={mark.onOpen}
              title={t('mention.markOpen', { name: p.mark })}
              aria-label={t('mention.markOpen', { name: p.mark })}
              className={cn(
                chip,
                'cursor-pointer transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              )}
            >
              {body}
            </button>
          ) : (
            <span key={i} title={t('mention.markTitle', { name: p.mark })} className={chip}>
              {body}
            </span>
          );
        }
        if ('figma' in p)
          return (
            <span
              key={i}
              title={t('mention.figmaTitle', { label: p.figma })}
              className="mx-px inline-flex max-w-full translate-y-[-1px] items-center gap-1 rounded-[6px] border border-hairline bg-accent px-1.5 py-px align-middle font-mono text-[0.8em] leading-snug text-foreground"
            >
              <Frame className="size-3 shrink-0 opacity-75" aria-hidden />
              <span className="truncate">{p.figma}</span>
            </span>
          );
        if ('notion' in p)
          return (
            <span
              key={i}
              title={t('mention.notionTitle', { label: p.notion })}
              className="mx-px inline-flex max-w-full translate-y-[-1px] items-center gap-1 rounded-[6px] border border-hairline bg-accent px-1.5 py-px align-middle font-mono text-[0.8em] leading-snug text-foreground"
            >
              <BookOpen className="size-3 shrink-0 opacity-75" aria-hidden />
              <span className="truncate">{p.notion}</span>
            </span>
          );
        if ('session' in p)
          return (
            <span
              key={i}
              title={t('mention.sessionTitle', { label: p.session })}
              className="mx-px inline-flex max-w-full translate-y-[-1px] items-center gap-1 rounded-[6px] border border-emphasis/30 bg-emphasis/10 px-1.5 py-px align-middle font-mono text-[0.8em] leading-snug text-foreground"
            >
              <Bot className="size-3 shrink-0 opacity-75" aria-hidden />
              <span className="truncate">{sessionChipName(p.session)}</span>
            </span>
          );
        if ('mr' in p) {
          const mr = mrs?.get(p.mr);
          const tone = mr ? mrTone(mr) : null;
          const Icon = tone?.Icon ?? GitMerge;
          const state = tone ? t(`mention.mrState.${tone.key}`) : null;
          return (
            <span
              key={i}
              title={
                mr
                  ? t('mention.mrTitleState', { iid: p.mr, state, title: mr.title })
                  : mrs
                    ? t('mention.mrUnknown', { iid: p.mr })
                    : t('mention.mrTitle', { iid: p.mr })
              }
              className={cn(
                'mx-px inline-flex max-w-full translate-y-[-1px] items-center gap-1 rounded-[6px] border px-1.5 py-px align-middle font-mono text-[0.8em] leading-snug',
                tone?.chip ?? 'border-primary/25 bg-primary/10 text-primary-ink',
              )}
            >
              <Icon className="size-3 shrink-0 opacity-75" aria-hidden />
              <span className="truncate">!{p.mr}</span>
              {tone && tone.key !== 'open' && (
                <span className="shrink-0 font-sans opacity-80">· {state}</span>
              )}
            </span>
          );
        }
        if ('branch' in p)
          return (
            <span
              key={i}
              title={t('mention.branchTitle', { name: p.branch })}
              className="mx-px inline-flex max-w-full translate-y-[-1px] items-center gap-1 rounded-[6px] border border-success/30 bg-success/10 px-1.5 py-px align-middle font-mono text-[0.8em] leading-snug text-foreground"
            >
              <GitBranch className="size-3 shrink-0 opacity-75" aria-hidden />
              <span className="truncate">{p.branch}</span>
            </span>
          );
        if ('person' in p)
          return (
            <span
              key={i}
              title={t('mention.personTitle', { email: p.person })}
              className="mx-px inline-flex max-w-full translate-y-[-1px] items-center gap-1 rounded-[6px] border border-emphasis/30 bg-emphasis/10 px-1.5 py-px align-middle text-[0.85em] leading-snug text-foreground"
            >
              <AtSign className="size-3 shrink-0 opacity-75" aria-hidden />
              <span className="truncate">{p.person}</span>
            </span>
          );
        const dir = p.path.endsWith('/');
        const Icon = fileIcon(p.path, dir);
        return (
          <span
            key={i}
            title={t('mention.chipTitle', { path: p.path })}
            className={cn(
              'mx-px inline-flex max-w-full translate-y-[-1px] items-center gap-1 rounded-[6px] border px-1.5 py-px align-middle font-mono text-[0.8em] leading-snug',
              isLocalMention(p.path)
                ? 'border-warning/30 bg-warning/10 text-foreground'
                : 'border-primary/25 bg-primary/10 text-primary-ink',
            )}
          >
            <Icon className="size-3 shrink-0 opacity-75" aria-hidden />
            <span className="truncate">
              {baseName(p.path)}
              {dir && '/'}
            </span>
          </span>
        );
      })}
    </span>
  );
}
