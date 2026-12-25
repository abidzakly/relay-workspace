import { AtSign, ChevronDown, FileText, Maximize2, Paperclip, RefreshCw } from 'lucide-react';
import { useMemo, useRef, useState, type ClipboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ENGINE_CAPS, uniqueLabel, type AgentKind } from '@relay/shared';
import {
  EMPTY_FIGMA_ROWS,
  FigmaLinksField,
  figmaLinksOf,
  figmaMentionsOf,
  figmaRowsProblem,
  type FigmaRow,
} from '@/components/figma/FigmaLinksField';
import {
  EMPTY_NOTION_ROWS,
  NotionDocsField,
  notionLinksOf,
  notionMentionsOf,
  type NotionRow,
} from '@/components/notion/NotionDocsField';
import { DropOverlay } from '@/components/dropzone/DropOverlay';
import { RichBox } from '@/components/richComposer/RichBox';
import type { RichFieldHandle } from '@/components/richComposer/RichField';
import { useWsMention } from '@/components/mention/useWsMention';
import { useDropzone } from '@/components/dropzone/useDropzone';
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useCardContent } from '@/lib/workflowApi';
import { InstructionsEditorDialog } from './InstructionsEditorDialog';
import {
  addFiles,
  ATTACH_FILE_MAX_BYTES,
  ATTACH_FILES_MAX,
  AttachmentList,
  removeFile,
  toAttachments,
  useRevokeOnUnmount,
  type AttachFile,
} from './attachments';
import { Spinner } from '@/components/loading';

export const BRIEF_FILES_MAX = ATTACH_FILES_MAX;
export const BRIEF_FILE_MAX_BYTES = ATTACH_FILE_MAX_BYTES;

export type BriefFile = AttachFile;

export interface Brief {
  extraPrompt: string;
  /** Figma node links with their `@figma:` labels, on top of the card's own. */
  figma: FigmaRow[];
  files: BriefFile[];
  /** "Agent may edit Figma": Claude also gets the Figma bridge edit tools. */
  figmaWrite: boolean;
  /** Notion docs with their `@notion:` labels (Start dialogs only). */
  notion: NotionRow[];
}

export const EMPTY_BRIEF: Brief = {
  extraPrompt: '',
  figma: EMPTY_FIGMA_ROWS,
  files: [],
  figmaWrite: false,
  notion: EMPTY_NOTION_ROWS,
};

/** The Figma edit flag as the API takes it: Claude only. */
export function figmaWriteRequest(
  b: Brief,
  agent: AgentKind | null | undefined,
): { figmaWrite: true } | Record<string, never> {
  return !!agent && ENGINE_CAPS[agent].mcp && b.figmaWrite ? { figmaWrite: true } : {};
}

/** Why the brief's Figma links cannot be used yet (a bad link or label, or a label still being made), or null. */
export const briefFigmaProblem = (b: Brief) => figmaRowsProblem(b.figma);

/** The brief's Figma links as the API takes them (none: nothing). */
export function figmaRequest(
  b: Brief,
): { figmaLinks: ReturnType<typeof figmaLinksOf> } | Record<string, never> {
  const figmaLinks = figmaLinksOf(b.figma);
  return figmaLinks.length ? { figmaLinks } : {};
}

/** The brief's Notion docs as the API takes them (none: nothing). */
export function notionRequest(
  b: Brief,
): { notionDocs: ReturnType<typeof notionLinksOf> } | Record<string, never> {
  const notionDocs = notionLinksOf(b.notion ?? []);
  return notionDocs.length ? { notionDocs } : {};
}

/** The files as the API takes them. */
export const briefAttachments = toAttachments;

/** Nothing written, linked, attached or picked. */
export function briefIsEmpty(b: Brief): boolean {
  return (
    !b.extraPrompt.trim() &&
    !b.figma.some((r) => r.url.trim()) &&
    !(b.notion ?? []).some((r) => r.input.trim()) &&
    b.files.length === 0
  );
}

/**
 * A card's brief on top of its order's brief (bulk start: one brief shared by every card of a stack). Instructions:
 * the order's, then the card's. Figma links and files: both, without repeats. `filesOver` = more files than one start takes.
 */
export function mergeBriefs(order: Brief | null, card: Brief): Brief & { filesOver: boolean } {
  if (!order || briefIsEmpty(order)) return { ...card, filesOver: false };
  const text = [order.extraPrompt.trim(), card.extraPrompt.trim()].filter(Boolean).join('\n\n');
  // The card's links keep their labels; an order link whose label the card uses gets a suffix.
  const figma: FigmaRow[] = [];
  for (const r of [...card.figma, ...order.figma]) {
    if (!r.url.trim() || figma.some((f) => f.url.trim() === r.url.trim())) continue;
    const taken = figma.map((f) => f.label);
    figma.push(
      r.label && taken.includes(r.label) ? { ...r, label: uniqueLabel(r.label, taken) } : r,
    );
  }
  // Notion docs: the card's first, the order's after, each page once; a taken label gets a suffix.
  const notion: NotionRow[] = [];
  for (const r of [...(card.notion ?? []), ...(order.notion ?? [])]) {
    const page = notionLinksOf([r])[0]?.pageId ?? r.input.trim();
    if (
      !r.input.trim() ||
      notion.some((n) => (notionLinksOf([n])[0]?.pageId ?? n.input.trim()) === page)
    )
      continue;
    const taken = notion.map((n) => n.label);
    notion.push(
      r.label && taken.includes(r.label) ? { ...r, label: uniqueLabel(r.label, taken) } : r,
    );
  }
  const key = (f: BriefFile) => `${f.file.name}:${f.file.size}`;
  const seen = new Set<string>();
  const files = [...order.files, ...card.files].filter((f) =>
    seen.has(key(f)) ? false : (seen.add(key(f)), true),
  );
  return {
    extraPrompt: text,
    figma: figma.length ? figma : EMPTY_FIGMA_ROWS,
    files,
    figmaWrite: card.figmaWrite || order.figmaWrite,
    notion,
    filesOver: files.length > BRIEF_FILES_MAX,
  };
}

/**
 * What the agent gets on top of the card title: a preview of the card body it will read (whole body, parent card as
 * background, embedded images), the user's own instructions, and files to open (paste, drop or pick).
 */
export function CardBrief({
  cardId,
  workspaceId,
  agent,
  value,
  onChange,
  disabled,
}: {
  cardId: string | null;
  /** The Relay workspace: `@` mentions offer its files. */
  workspaceId: string;
  agent: AgentKind;
  value: Brief;
  onChange: (b: Brief) => void;
  disabled?: boolean;
}) {
  const content = useCardContent(cardId);
  const [open, setOpen] = useState(false);
  const c = content.data;
  return (
    <BriefFields
      workspaceId={workspaceId}
      agent={agent}
      value={value}
      onChange={onChange}
      notion={{ found: c?.links ?? [], cardPageId: cardId }}
      {...(disabled !== undefined ? { disabled } : {})}
    >
      <section className="rounded-surface border border-hairline">
        <button
          type="button"
          className="flex w-full items-center gap-2 px-3 py-2 text-left"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          disabled={!cardId}
        >
          <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">What the agent reads</span>
            <span className="block text-xs text-muted-foreground">
              {!cardId
                ? 'Pick a card first.'
                : content.isPending
                  ? 'Reading the card from Notion…'
                  : content.error
                    ? 'Could not read the card. The agent gets the title and the Notion link.'
                    : c
                      ? [
                          c.chars > 0 ? `${c.chars.toLocaleString()} chars` : 'Empty body',
                          c.imageCount > 0 &&
                            `${c.imageCount} image${c.imageCount === 1 ? '' : 's'}`,
                          c.fileCount > 0 && `${c.fileCount} file${c.fileCount === 1 ? '' : 's'}`,
                          c.parent && `parent: ${c.parent.title}`,
                          c.truncated && 'cut to fit',
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : ''}
            </span>
          </span>
          {content.isPending && cardId ? (
            <Spinner className="size-4" aria-hidden />
          ) : (
            <ChevronDown
              className={cn('size-4 transition-transform', open && 'rotate-180')}
              aria-hidden
            />
          )}
        </button>
        {open && cardId && (
          <div className="grid gap-2 border-t border-hairline px-3 py-2">
            {content.error && (
              <p className="text-xs text-destructive">{describeError(content.error)}</p>
            )}
            {c && (
              <>
                <pre className="max-h-48 overflow-y-auto font-mono text-2xs whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
                  {c.excerpt || '(empty)'}
                  {c.chars > c.excerpt.length ? '\n…' : ''}
                </pre>
                {c.parentError && (
                  <p className="text-xs text-muted-foreground">
                    Parent card unreadable: {c.parentError}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  The agent gets the whole body, the parent card as background, and the card images
                  as files. It lists the requirements it derived before its plan.
                </p>
              </>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 justify-self-start text-xs"
              disabled={content.isFetching}
              onClick={() => void content.refetch()}
            >
              <RefreshCw
                className={cn('size-3.5', content.isFetching && 'motion-safe:animate-spin')}
                aria-hidden
              />
              Re-read
            </Button>
          </div>
        )}
      </section>
    </BriefFields>
  );
}

/**
 * The part of a brief the user writes: instructions, Figma links, Notion docs and files (paste, drop or pick).
 * `children` go on top (Start: the card preview); a paste anywhere in the block adds files.
 */
export function BriefFields({
  workspaceId,
  agent,
  value,
  onChange,
  disabled,
  instructionsPlaceholder,
  notion,
  children,
}: {
  /** The Relay workspace: `@` mentions offer its files. */
  workspaceId: string;
  agent: AgentKind;
  value: Brief;
  onChange: (b: Brief) => void;
  disabled?: boolean;
  instructionsPlaceholder?: string;
  /** Offer Notion docs (the Start dialogs): links found in the card body are suggested. Unset = no Notion field. */
  notion?: { found?: readonly string[]; cardPageId?: string | null };
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const instructions = useRef<RichFieldHandle>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const ws = useWsMention(workspaceId, disabled ? { disabled } : {});
  const figmaMentions = useMemo(() => figmaMentionsOf(value.figma), [value.figma]);
  const notionRows = value.notion ?? EMPTY_NOTION_ROWS;
  const notionMentions = useMemo(
    () => (notion ? notionMentionsOf(notionRows) : []),
    [notion, notionRows],
  );
  const mention = useMemo(
    () => ({ ...ws, figma: figmaMentions, notion: notionMentions }),
    [ws, figmaMentions, notionMentions],
  );
  const placeholder = instructionsPlaceholder ?? t('cockpit.brief.instructionsPlaceholder');
  const setPrompt = (extraPrompt: string) => onChange({ ...value, extraPrompt });
  useRevokeOnUnmount(value.files);

  const add = (list: Iterable<File>) => {
    const r = addFiles(value.files, list);
    setError(r.error);
    onChange({ ...value, files: r.files });
  };

  const remove = (id: string) => onChange({ ...value, files: removeFile(value.files, id) });

  const onPaste = (e: ClipboardEvent) => {
    const files = [...e.clipboardData.files];
    if (files.length === 0) return;
    e.preventDefault();
    add(files);
  };
  const dz = useDropzone(
    { maxFiles: BRIEF_FILES_MAX - value.files.length, ...(disabled ? { disabled } : {}) },
    add,
    setError,
  );

  return (
    <div className="relative grid gap-3 rounded-surface" onPaste={onPaste} {...dz.bind}>
      <DropOverlay
        drag={dz.drag}
        title={t('shell.dropzone.attach')}
        hint={t('shell.upload.filesHint', { count: BRIEF_FILES_MAX })}
      />
      {children}

      <div className="grid gap-1">
        <div className="flex items-center gap-2">
          <label htmlFor={`${workspaceId}-brief`} className="flex-1 text-xs text-muted-foreground">
            {t('cockpit.brief.instructions')}
          </label>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 px-1.5"
            disabled={disabled}
            aria-label={t('mention.button')}
            title={t('mention.buttonHint')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => instructions.current?.mention()}
          >
            <AtSign className="size-3.5" aria-hidden />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 px-1.5"
            disabled={disabled}
            aria-label={t('cockpit.brief.expand')}
            title={t('cockpit.brief.expandHint')}
            onClick={() => setEditorOpen(true)}
          >
            <Maximize2 className="size-3.5" aria-hidden />
          </Button>
        </div>
        <RichBox
          ref={instructions}
          id={`${workspaceId}-brief`}
          value={value.extraPrompt}
          disabled={disabled}
          onChange={setPrompt}
          placeholder={placeholder}
          className="min-h-36 text-foreground"
          mention={mention}
        />
        <InstructionsEditorDialog
          open={editorOpen}
          onClose={() => setEditorOpen(false)}
          returnFocus={() => instructions.current?.focus()}
          value={value.extraPrompt}
          onValueChange={setPrompt}
          mention={mention}
          placeholder={placeholder}
          disabled={disabled}
        />
        <p className="text-2xs text-muted-foreground">{t('cockpit.brief.instructionsHint')}</p>
      </div>

      <FigmaLinksField
        value={value.figma}
        onChange={(figma) => onChange({ ...value, figma })}
        {...(disabled !== undefined ? { disabled } : {})}
      />

      <label className="flex items-start gap-2 text-xs">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={value.figmaWrite && ENGINE_CAPS[agent].mcp}
          disabled={disabled || !ENGINE_CAPS[agent].mcp}
          onChange={(e) => onChange({ ...value, figmaWrite: e.target.checked })}
        />
        <span className="grid gap-0.5">
          <span className="font-medium text-foreground">{t('cockpit.brief.figmaWrite')}</span>
          <span className="text-muted-foreground">
            {ENGINE_CAPS[agent].mcp
              ? t('cockpit.brief.figmaWriteHint')
              : t('cockpit.brief.figmaWriteCursor')}
          </span>
        </span>
      </label>

      {notion && (
        <NotionDocsField
          value={notionRows}
          onChange={(rows) => onChange({ ...value, notion: rows })}
          found={notion.found ?? []}
          excludePageId={notion.cardPageId ?? null}
          {...(disabled !== undefined ? { disabled } : {})}
        />
      )}

      <div className="grid gap-2 rounded-surface border border-dashed border-hairline px-3 py-2">
        <div className="flex items-center gap-2">
          <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 text-xs text-muted-foreground">
            {t('shell.upload.briefFiles', { count: BRIEF_FILES_MAX })}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            disabled={disabled || value.files.length >= BRIEF_FILES_MAX}
            onClick={() => input.current?.click()}
          >
            {t('shell.upload.addFiles')}
          </Button>
          <input
            ref={input}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) add(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
        <AttachmentList
          files={value.files}
          onRemove={remove}
          {...(disabled !== undefined ? { disabled } : {})}
        />
        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>
    </div>
  );
}
