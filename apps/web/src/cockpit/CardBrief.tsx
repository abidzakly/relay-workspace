import { ChevronDown, FileText, Paperclip, RefreshCw } from 'lucide-react';
import { useRef, useState, type ClipboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { parseFigmaUrl, ENGINE_CAPS, type AgentKind as Agent } from '@relay/shared';
import { DropOverlay } from '@/components/dropzone/DropOverlay';
import { useDropzone } from '@/components/dropzone/useDropzone';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { describeError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useCardContent } from '@/lib/workflowApi';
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
export const BRIEF_PROMPT_MAX = 8_000;

export type BriefFile = AttachFile;

export interface Brief {
  extraPrompt: string;
  /** Figma node links (space or newline separated), on top of the card's own. */
  figmaUrl: string;
  files: BriefFile[];
  /** "Agent may edit Figma": Claude also gets the Figma bridge edit tools. */
  figmaWrite: boolean;
}

export const EMPTY_BRIEF: Brief = { extraPrompt: '', figmaUrl: '', files: [], figmaWrite: false };

type AgentKind = Agent | null | undefined | '';

/** The Figma edit flag as the API takes it: Claude only. */
export function figmaWriteRequest(
  b: Brief,
  agent: AgentKind,
): { figmaWrite: true } | Record<string, never> {
  return !!agent && ENGINE_CAPS[agent].mcp && b.figmaWrite ? { figmaWrite: true } : {};
}

/** Why the typed Figma links cannot be used, or null. A link must point at a node: a whole file is too big. */
export function figmaLinkProblem(text: string): string | null {
  const links = text.split(/\s+/).filter(Boolean);
  for (const l of links) {
    const p = parseFigmaUrl(l);
    if (!p) return `Not a Figma design link: ${l.slice(0, 60)}`;
    if (!p.nodeId) {
      return 'This link has no node. In Figma, select the frame and use Copy link to selection.';
    }
  }
  return null;
}

/** The files as the API takes them. */
export const briefAttachments = toAttachments;

/** Nothing written, linked, attached or picked. */
export function briefIsEmpty(b: Brief): boolean {
  return !b.extraPrompt.trim() && !b.figmaUrl.trim() && b.files.length === 0;
}

/**
 * A card's brief on top of its order's brief (bulk start: one brief shared by every card of a stack). Instructions:
 * the order's, then the card's. Figma links and files: both, without repeats. `filesOver` / `promptOver` = more than one start takes.
 */
export function mergeBriefs(
  order: Brief | null,
  card: Brief,
): Brief & { filesOver: boolean; promptOver: boolean } {
  if (!order || briefIsEmpty(order)) return { ...card, filesOver: false, promptOver: false };
  const text = [order.extraPrompt.trim(), card.extraPrompt.trim()].filter(Boolean).join('\n\n');
  const links = [
    ...new Set([...order.figmaUrl.split(/\s+/), ...card.figmaUrl.split(/\s+/)].filter(Boolean)),
  ];
  const key = (f: BriefFile) => `${f.file.name}:${f.file.size}`;
  const seen = new Set<string>();
  const files = [...order.files, ...card.files].filter((f) =>
    seen.has(key(f)) ? false : (seen.add(key(f)), true),
  );
  return {
    extraPrompt: text,
    figmaUrl: links.join('\n'),
    files,
    figmaWrite: card.figmaWrite || order.figmaWrite,
    filesOver: files.length > BRIEF_FILES_MAX,
    promptOver: text.length > BRIEF_PROMPT_MAX,
  };
}

/**
 * What the agent gets on top of the card title: a preview of the card body it will read (whole body, parent card as
 * background, embedded images), the user's own instructions, and files to open (paste, drop or pick).
 */
export function CardBrief({
  cardId,
  value,
  onChange,
  disabled,
  agent,
}: {
  cardId: string | null;
  value: Brief;
  onChange: (b: Brief) => void;
  disabled?: boolean;
  /** The agent the card starts with: "Agent may edit Figma" is Claude only. */
  agent?: AgentKind;
}) {
  const content = useCardContent(cardId);
  const [open, setOpen] = useState(false);
  const c = content.data;
  return (
    <BriefFields
      value={value}
      onChange={onChange}
      agent={agent}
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
 * The part of a brief the user writes: instructions, Figma links and files (paste, drop or pick).
 * `children` go on top (Start: the card preview); a paste anywhere in the block adds files.
 */
export function BriefFields({
  value,
  onChange,
  disabled,
  instructionsPlaceholder = 'Context the card does not say: scope limits, where to look, what to avoid…',
  children,
  agent,
}: {
  value: Brief;
  onChange: (b: Brief) => void;
  disabled?: boolean;
  instructionsPlaceholder?: string;
  children?: ReactNode;
  /** The session's agent; the Figma edit checkbox is Claude only. Unset = the checkbox is hidden. */
  agent?: AgentKind;
}) {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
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

  const figmaProblem = figmaLinkProblem(value.figmaUrl);
  return (
    <div className="relative grid gap-3 rounded-surface" onPaste={onPaste} {...dz.bind}>
      <DropOverlay
        drag={dz.drag}
        title={t('shell.dropzone.attach')}
        hint={t('shell.upload.filesHint', { count: BRIEF_FILES_MAX })}
      />
      {children}

      <label className="grid gap-1 text-xs text-muted-foreground">
        Your instructions (optional)
        <Textarea
          value={value.extraPrompt}
          maxLength={BRIEF_PROMPT_MAX}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, extraPrompt: e.target.value })}
          placeholder={instructionsPlaceholder}
          className="min-h-24 text-sm text-foreground"
        />
      </label>

      <label className="grid gap-1 text-xs text-muted-foreground">
        Figma link (optional)
        <Input
          value={value.figmaUrl}
          maxLength={4_000}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, figmaUrl: e.target.value })}
          placeholder="https://www.figma.com/design/…?node-id=12-34"
          aria-invalid={!!figmaProblem}
          className="text-sm text-foreground"
        />
        {figmaProblem ? (
          <span className="text-destructive">{figmaProblem}</span>
        ) : (
          <span>
            The agent gets every layer's properties and a render, read from the Figma plugin and
            kept for this card until its MR is merged. Figma links in the card are included too.
          </span>
        )}
      </label>

      {agent !== undefined && (
        <label className="flex items-start gap-2 text-xs">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={value.figmaWrite && !!agent && ENGINE_CAPS[agent].mcp}
            disabled={disabled || !(!!agent && ENGINE_CAPS[agent].mcp)}
            onChange={(e) => onChange({ ...value, figmaWrite: e.target.checked })}
          />
          <span className="grid gap-0.5">
            <span className="font-medium text-foreground">Agent may edit Figma</span>
            <span className="text-muted-foreground">
              {!!agent && ENGINE_CAPS[agent].mcp
                ? 'Through the Figma plugin bridge, as the account signed in to Figma desktop (it needs edit access, and the plugin open outside Dev Mode). Each change asks you first. Off: it only reads Figma, and lists design changes in its report.'
                : 'This agent gets the Figma files, not the Figma tools.'}
            </span>
          </span>
        </label>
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
