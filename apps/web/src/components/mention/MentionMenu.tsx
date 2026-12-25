import {
  Bot,
  ChevronRight,
  Frame,
  GitBranch,
  BookOpen,
  HardDrive,
  ShieldAlert,
  TriangleAlert,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/mr/Avatar';
import { Spinner } from '@/components/loading';
import { FADE_RISE } from '@/lib/motion/patterns';
import { cn } from '@/lib/utils';
import { fileIcon } from './fileIcon';
import { baseName, dirName } from './mentionParse';
import { mrTone } from './mrTone';
import { matchIndices } from './rankPaths';
import type { MentionItem, MentionSection, MentionStatus } from './types';

const WIDTH = 384;

/** The state dot of a session row: live ones stand out, a paused one is grey. */
const SESSION_DOT = {
  working: 'bg-success',
  needsYou: 'bg-primary',
  done: 'bg-muted-foreground/60',
  idle: 'bg-muted-foreground/40',
  paused: 'bg-muted-foreground/25',
} as const;
const ROOM = 340;

/** `name` with the characters that match the query marked. */
function Marked({ text, query }: { text: string; query: string }) {
  const hits = matchIndices(query, text);
  if (hits.size === 0) return <>{text}</>;
  return (
    <>
      {[...text].map((c, i) =>
        hits.has(i) ? (
          <span
            key={i}
            className="text-primary-ink underline decoration-primary/40 underline-offset-2"
          >
            {c}
          </span>
        ) : (
          <Fragment key={i}>{c}</Fragment>
        ),
      )}
    </>
  );
}

function Kbd({ children }: { children: string }) {
  return (
    <kbd className="inline-flex h-4 min-w-4 items-center justify-center rounded-[4px] border border-hairline bg-muted px-1 font-mono text-[10px] leading-none text-foreground/80">
      {children}
    </kbd>
  );
}

/**
 * The suggestion list under the word being typed: grouped rows (people, changed files, repository, this computer),
 * one highlighted row that glides between choices, and a key-hint footer. Portalled to `<body>` (fixed) so drawers
 * and panels do not clip it; marked `data-floating-menu` so a dialog does not treat clicks on it as outside.
 */
export function MentionMenu({
  open,
  locate,
  caret,
  listId,
  query,
  sections,
  active,
  status,
  onPick,
  onHover,
}: {
  open: boolean;
  /** Where a character of the box is on screen (see `MentionInput.point`). */
  locate: (index: number) => { x: number; top: number; height: number; box: DOMRect } | null;
  /** Index in the box's text the list hangs under (the `@`). */
  caret: number;
  listId: string;
  /** The text after the trigger, for marking matches. */
  query: string;
  sections: readonly MentionSection[];
  active: number;
  status: MentionStatus | null;
  onPick: (item: MentionItem) => void;
  onHover: (index: number) => void;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; up: boolean }>({
    left: 0,
    top: 0,
    up: false,
  });

  const place = useCallback(() => {
    const p = locate(caret);
    if (!p) return;
    const { box } = p;
    // Clamp inside the textarea's own box when the caret scrolled out of it.
    const top = Math.min(Math.max(p.top, box.top), box.bottom - p.height);
    const below = top + p.height + 6;
    const up = window.innerHeight - below < ROOM && top > ROOM;
    const width = Math.min(WIDTH, window.innerWidth - 16);
    const left = Math.min(Math.max(8, p.x - 14), window.innerWidth - width - 8);
    setPos(up ? { left, bottom: window.innerHeight - top + 6, up } : { left, top: below, up });
  }, [locate, caret]);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, place]);

  useEffect(() => {
    if (open)
      ref.current
        ?.querySelector(`#${CSS.escape(`${listId}-${active}`)}`)
        ?.scrollIntoView({ block: 'nearest' });
  }, [active, listId, open]);

  const flat = sections.flatMap((s) => s.items);
  const activeItem = flat[active];
  const folderActive = activeItem?.kind === 'file' && activeItem.dir;

  let index = -1;
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          ref={ref}
          data-floating-menu=""
          variants={FADE_RISE}
          initial="hidden"
          animate="shown"
          exit="gone"
          style={{
            left: pos.left,
            top: pos.top,
            bottom: pos.bottom,
            width: Math.min(WIDTH, window.innerWidth - 16),
          }}
          className={cn(
            'pointer-events-auto fixed z-[70] flex max-h-[min(22rem,60vh)] flex-col overflow-hidden rounded-sheet border border-hairline bg-popover/95 text-popover-foreground shadow-float backdrop-blur-md',
            pos.up ? 'origin-bottom-left' : 'origin-top-left',
          )}
          onMouseDown={(e) => e.preventDefault()}
        >
          <div
            id={listId}
            role="listbox"
            aria-label={t('mention.listLabel')}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1 [scrollbar-width:thin]"
          >
            {sections.map((s) =>
              s.items.length === 0 ? null : (
                <div key={s.id} role="group" aria-label={s.label} className="grid gap-px pb-1">
                  <div className="flex items-center gap-1.5 px-2 pt-1.5 pb-1 text-micro font-semibold tracking-[0.06em] text-muted-foreground uppercase">
                    {s.id === 'local' && <HardDrive className="size-3" aria-hidden />}
                    {s.id === 'conflict' && (
                      <TriangleAlert className="size-3 text-destructive" aria-hidden />
                    )}
                    {s.label}
                  </div>
                  {s.items.map((item) => {
                    index++;
                    const i = index;
                    const on = i === active;
                    return (
                      <div
                        key={`${s.id}:${item.key}`}
                        id={`${listId}-${i}`}
                        role="option"
                        aria-selected={on}
                        onMouseEnter={() => onHover(i)}
                        onClick={() => onPick(item)}
                        className={cn(
                          'relative flex min-w-0 cursor-pointer items-center gap-2.5 rounded-control px-2 py-1.5 text-sm',
                          on ? 'text-accent-foreground' : 'text-foreground',
                        )}
                      >
                        {on && (
                          <motion.span
                            layoutId={`${listId}-hl`}
                            aria-hidden
                            className="absolute inset-0 -z-10 rounded-control bg-accent"
                            transition={{ type: 'spring', visualDuration: 0.18, bounce: 0 }}
                          />
                        )}
                        <Row item={item} query={query} />
                      </div>
                    );
                  })}
                </div>
              ),
            )}
            {status && <StatusLine status={status} />}
          </div>
          <div className="flex shrink-0 items-center gap-3 border-t border-hairline bg-muted/40 px-2.5 py-1.5 text-2xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd>
              {t('mention.hints.navigate')}
            </span>
            <span className="inline-flex items-center gap-1">
              <Kbd>{folderActive ? 'Tab' : '↵'}</Kbd>
              {folderActive ? t('mention.hints.open') : t('mention.hints.insert')}
            </span>
            <span className="ml-auto inline-flex items-center gap-1">
              <Kbd>Esc</Kbd>
              {t('mention.hints.close')}
            </span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function Row({ item, query }: { item: MentionItem; query: string }) {
  const { t } = useTranslation();
  if (item.kind === 'person') {
    const p = item.person;
    return (
      <>
        <Avatar name={p.name ?? p.username} src={p.avatar} size="sm" />
        <span className="min-w-0 truncate font-medium">
          <Marked text={p.name ?? `@${p.username}`} query={query} />
        </span>
        {p.name && (
          <span className="ml-auto min-w-0 shrink-0 truncate text-xs text-muted-foreground">
            @{p.username}
          </span>
        )}
      </>
    );
  }
  if (item.kind === 'mr') {
    const tone = mrTone(item);
    const finished = tone.key === 'merged' || tone.key === 'closed';
    return (
      <>
        <span
          className={cn('grid size-6 shrink-0 place-items-center rounded-[6px] border', tone.tile)}
        >
          <tone.Icon className="size-3.5" aria-hidden />
        </span>
        <span className="shrink-0 font-mono text-xs font-medium">
          !<Marked text={String(item.iid)} query={query} />
        </span>
        <span
          className={cn(
            'min-w-0 truncate text-xs',
            finished ? 'text-muted-foreground/80' : 'text-muted-foreground',
          )}
          title={item.title}
        >
          {item.title}
        </span>
        <span
          className={cn(
            'ml-auto shrink-0 rounded-full border px-1.5 py-px text-[10px] leading-4 font-medium',
            tone.chip,
          )}
        >
          {t(`mention.mrState.${tone.key}`)}
        </span>
      </>
    );
  }
  if (item.kind === 'figma') {
    return (
      <>
        <span className="grid size-6 shrink-0 place-items-center rounded-[6px] border border-hairline bg-card text-muted-foreground">
          <Frame className="size-3.5" aria-hidden />
        </span>
        <span className="min-w-0 truncate font-mono text-xs font-medium" title={item.url}>
          <Marked text={item.label} query={query} />
        </span>
        {item.auto && (
          <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
            {t('mention.figmaAuto')}
          </span>
        )}
      </>
    );
  }
  if (item.kind === 'notion') {
    return (
      <>
        <span className="grid size-6 shrink-0 place-items-center rounded-[6px] border border-hairline bg-card text-muted-foreground">
          <BookOpen className="size-3.5" aria-hidden />
        </span>
        <span
          className="min-w-0 truncate font-mono text-xs font-medium"
          title={item.title ?? item.url}
        >
          <Marked text={item.label} query={query} />
        </span>
        {item.title && (
          <span className="min-w-0 truncate text-[11px] text-muted-foreground">{item.title}</span>
        )}
        {item.auto && (
          <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
            {t('mention.figmaAuto')}
          </span>
        )}
      </>
    );
  }
  if (item.kind === 'session') {
    return (
      <>
        <span className="relative grid size-6 shrink-0 place-items-center rounded-[6px] border border-hairline bg-card text-muted-foreground">
          <Bot className="size-3.5" aria-hidden />
          <span
            aria-hidden
            className={cn(
              'absolute -top-0.5 -right-0.5 size-2 rounded-full ring-2 ring-popover',
              SESSION_DOT[item.state],
            )}
          />
        </span>
        <span className="min-w-0 truncate text-xs font-medium" title={item.token}>
          <Marked text={item.title} query={query} />
        </span>
        {item.where && (
          <span className="min-w-0 truncate text-[11px] text-muted-foreground">{item.where}</span>
        )}
        <span
          className={cn(
            'ml-auto shrink-0 rounded-full border px-1.5 py-px text-[10px] leading-4 font-medium',
            item.state === 'working' || item.state === 'needsYou'
              ? 'border-success/30 bg-success/10 text-foreground'
              : 'border-hairline text-muted-foreground',
          )}
        >
          {t(`shell.cardAgent.state.${item.state}`)}
        </span>
      </>
    );
  }
  if (item.kind === 'branch') {
    return (
      <>
        <span className="grid size-6 shrink-0 place-items-center rounded-[6px] border border-hairline bg-card text-muted-foreground">
          <GitBranch className="size-3.5" aria-hidden />
        </span>
        <span className="min-w-0 truncate font-mono text-xs font-medium" title={item.name}>
          <Marked text={item.name} query={query} />
        </span>
        {item.remoteOnly && (
          <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
            {t('mention.branchRemote')}
          </span>
        )}
      </>
    );
  }
  const Icon = fileIcon(item.path, item.dir);
  const name = baseName(item.path);
  const dir = dirName(item.path);
  const c = item.change;
  const conflict = item.section === 'conflict';
  return (
    <>
      <span
        className={cn(
          'relative grid size-6 shrink-0 place-items-center rounded-[6px] border border-hairline bg-card',
          item.dir ? 'text-primary-ink' : 'text-muted-foreground',
          conflict && 'border-destructive/40 bg-destructive/10 text-destructive',
        )}
      >
        {conflict ? (
          <TriangleAlert className="size-3.5" aria-hidden />
        ) : (
          <Icon className="size-3.5" aria-hidden />
        )}
        {c && (
          <span
            aria-hidden
            className={cn(
              'absolute -top-0.5 -right-0.5 size-2 rounded-full ring-2 ring-popover',
              c.status === 'added' && 'bg-success',
              c.status === 'deleted' && 'bg-destructive',
              c.status === 'renamed' && 'bg-warning',
              c.status === 'modified' && 'bg-primary',
            )}
          />
        )}
      </span>
      <span className="grid min-w-0 flex-1 leading-tight" title={item.path}>
        <span className="truncate font-medium">
          <Marked text={name} query={query} />
          {item.dir && '/'}
        </span>
        {dir && (
          <span className="truncate font-mono text-2xs text-muted-foreground" dir="rtl">
            {/* rtl keeps the end of a long folder path in view; the bdi keeps the text itself LTR. */}
            <bdi>{dir}</bdi>
          </span>
        )}
      </span>
      {conflict && (
        <span className="ml-1 shrink-0 rounded-full border border-destructive/40 px-1.5 text-2xs font-medium text-destructive">
          {t('mention.conflictBadge')}
        </span>
      )}
      {c && (
        <span
          className="ml-1 inline-flex shrink-0 items-center gap-1 font-mono text-2xs tabular-nums"
          title={t(`mention.status.${c.status}`)}
        >
          {c.added > 0 && <span className="text-success">+{c.added}</span>}
          {c.removed > 0 && <span className="text-destructive">−{c.removed}</span>}
        </span>
      )}
      {item.dir && <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
    </>
  );
}

function StatusLine({ status }: { status: MentionStatus }) {
  const { t } = useTranslation();
  const base = 'flex items-start gap-2 px-2 py-2 text-xs text-muted-foreground';
  switch (status.kind) {
    case 'loading':
      return (
        <p className={base} role="status">
          <Spinner className="mt-px size-3.5" aria-hidden /> {t('mention.loading')}
        </p>
      );
    case 'empty':
      return (
        <p className={base} role="status">
          {t(status.what === 'mrs' ? 'mention.emptyMrs' : 'mention.empty', { query: status.query })}
        </p>
      );
    case 'truncated':
      return <p className={cn(base, 'pt-0 text-2xs')}>{t('mention.truncated')}</p>;
    case 'unsupported':
      return (
        <p className={base} role="status">
          <HardDrive className="mt-px size-3.5 shrink-0" aria-hidden />
          {status.reason ?? t('mention.unsupported')}
        </p>
      );
    case 'notFound':
      return (
        <p className={base} role="status">
          {t('mention.notFound')}
        </p>
      );
    case 'notAllowed':
      return (
        <p className={cn(base, 'text-warning')} role="status">
          <ShieldAlert className="mt-px size-3.5 shrink-0" aria-hidden />
          {t('mention.notAllowed')}
        </p>
      );
  }
}
