import {
  AtSign,
  Bold,
  Code,
  Paperclip,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Plus,
  Strikethrough,
  Table,
  TextQuote,
  type LucideIcon,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { CHAT_FILES_MAX, UPLOAD_FILE_MAX_BYTES, UPLOAD_IMAGE_TYPES } from '@relay/shared';
import { useImageAttach } from '@/components/attach/useImageAttach';
import { useMarkAgainPending } from '@/components/chat/markAgainScope';
import { AttachmentList, attachedTokens, type AttachFile } from '@/cockpit/attachments';
import { ImagePreview } from '@/cockpit/ImagePreview';
import { allMarks, fitsLimit, markHexes, markTokens, nextMarkId } from '@/cockpit/marks';
import { looksBinary } from '@/lib/chatFilesApi';
import { DropOverlay } from '@/components/dropzone/DropOverlay';
import { useDropzone } from '@/components/dropzone/useDropzone';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Markdown } from '@/components/Markdown';
import { MentionMarks } from '@/components/mention/MentionMarks';
import { MentionMenu } from '@/components/mention/MentionMenu';
import { caretPoint } from '@/components/mention/caret';
import { baseName, splitMentions } from '@/components/mention/mentionParse';
import type { MentionItem } from '@/components/mention/types';
import {
  defaultInsert,
  useFileMention,
  type FileMentionOptions,
} from '@/components/mention/useFileMention';
import { isOpenMr } from '@/components/mention/mrTone';
import { useMrMentionFiles } from '@/components/mention/useMentionSources';
import { useRepoMrs } from '@/components/mention/useRepoMrs';
import { ImageSizer } from './ImageSizer';
import { describeError } from '@/lib/api';
import {
  applyEdit,
  codeBlock,
  DETAILS_BLOCK,
  insertBlock,
  link,
  MERMAID_BLOCK,
  PLANTUML_BLOCK,
  prefixLines,
  safeFilename,
  TABLE_BLOCK,
  TOC_BLOCK,
  triggerAt,
  wrap,
  type Edit,
  type Sel,
} from '@/lib/composerEdit';
import { sizedImage } from '@/lib/imageSize';
import { FADE_RISE } from '@/lib/motion/patterns';
import { useUpload } from '@/lib/mrApi';
import { IS_MAC } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';

/** Room kept for the marks' legend `withMarks` adds under the text on Send (per mark, plus its heading). */
const legendRoom = (marks: number) => (marks ? 260 + marks * 280 : 0);

const MOD = IS_MAC ? '⌘' : 'Ctrl+';
const SEND_HINT = IS_MAC ? '⌘↵ to send' : 'Ctrl+Enter to send';
const IMAGE_TYPES: readonly string[] = UPLOAD_IMAGE_TYPES;

export interface Person {
  username: string;
  name: string | null;
  avatar?: string | null;
}

type Tool = { label: string; icon: LucideIcon; keys?: string; run: (v: string, s: Sel) => Edit };

const TOOLS: Tool[][] = [
  [
    {
      label: 'Bold',
      icon: Bold,
      keys: `${MOD}B`,
      run: (v, s) => wrap(v, s, '**', '**', 'bold text'),
    },
    {
      label: 'Italic',
      icon: Italic,
      keys: `${MOD}I`,
      run: (v, s) => wrap(v, s, '_', '_', 'italic text'),
    },
    { label: 'Strikethrough', icon: Strikethrough, run: (v, s) => wrap(v, s, '~~', '~~', 'text') },
  ],
  [
    { label: 'Quote', icon: TextQuote, run: (v, s) => prefixLines(v, s, '> ') },
    { label: 'Inline code', icon: Code, run: (v, s) => wrap(v, s, '`', '`', 'code') },
    { label: 'Link', icon: Link2, keys: `${MOD}K`, run: link },
  ],
  [
    { label: 'Bulleted list', icon: List, run: (v, s) => prefixLines(v, s, '- ') },
    {
      label: 'Numbered list',
      icon: ListOrdered,
      run: (v, s) => prefixLines(v, s, (i) => `${i + 1}. `),
    },
    { label: 'Task list', icon: ListChecks, run: (v, s) => prefixLines(v, s, '- [ ] ') },
  ],
  [{ label: 'Table', icon: Table, run: (v, s) => insertBlock(v, s, TABLE_BLOCK, [2, 8]) }],
];

/** The "+" menu, GitLab's "More options". */
const MORE: { label: string; run: (v: string, s: Sel) => Edit }[] = [
  { label: 'Code block', run: (v, s) => codeBlock(v, s) },
  { label: 'Details block', run: (v, s) => insertBlock(v, s, DETAILS_BLOCK, 46) },
  { label: 'Horizontal rule', run: (v, s) => insertBlock(v, s, '---', 3) },
  { label: 'Mermaid diagram', run: (v, s) => insertBlock(v, s, MERMAID_BLOCK, 11) },
  { label: 'PlantUML diagram', run: (v, s) => insertBlock(v, s, PLANTUML_BLOCK, 12) },
  { label: 'Table of contents', run: (v, s) => insertBlock(v, s, TOC_BLOCK, TOC_BLOCK.length) },
];

/** A GitLab link to a file on the MR's source branch, or the path as code when the URL is unknown. */
function fileLink(path: string, blobBase: string | null): string {
  if (!blobBase) return `\`${path}\` `;
  const href = blobBase + path.split('/').map(encodeURIComponent).join('/');
  return `[${baseName(path)}](${href}) `;
}

/**
 * GitLab-style markdown comment box: Write / Preview, a formatting toolbar with a "+" menu, images by button,
 * paste or drop (uploaded to GitLab, audited), and `@` / `!` autocomplete. Plain markdown underneath, like GitLab's
 * plain-text mode; the caller decides what Send does.
 */
export function Composer({
  repo,
  iid,
  people = [],
  placeholder,
  submitLabel,
  pending,
  error,
  onSubmit,
  onCancel,
  autoFocus,
  className,
  initialValue,
  conflicts,
  fileInsert = 'link',
  allowEmpty = false,
  sendDisabled = false,
  files: filesMode = 'gitlab',
  maxLength,
  mention: mentionExtra,
  belowBox,
  tools,
}: {
  repo: string;
  /** Unset = no MR yet (Create MR): no MR file list for `@`. */
  iid?: number | undefined;
  people?: readonly Person[];
  placeholder: string;
  submitLabel: string;
  pending: boolean;
  error: unknown;
  /** `files`: the attached files in `local` mode (empty in `gitlab` mode, where they are links in the text). */
  onSubmit: (body: string, done: () => void, files: readonly AttachFile[]) => void;
  onCancel?: () => void;
  autoFocus?: boolean;
  className?: string;
  /** Starting text, e.g. a comment being edited. */
  initialValue?: string;
  /** Files a restack conflicts on: `@` lists them first, marked, in place of the MR's changed files. */
  conflicts?: readonly string[];
  /** What a picked file inserts: a GitLab link (comments) or `@path` (notes an agent reads). */
  fileInsert?: 'link' | 'path';
  /** Send works with an empty box (optional notes). */
  allowEmpty?: boolean;
  /** Send is off for a reason outside the box, e.g. nothing picked in the surrounding dialog. */
  sendDisabled?: boolean;
  /**
   * Where pasted, dropped or picked files go. `gitlab`: uploaded to the MR's project, a link goes in the text (comments).
   * `local`: held next to the box and handed to `onSubmit` (AI chats: they stay in Relay, never GitLab).
   */
  files?: 'gitlab' | 'local';
  /** Characters at most; a counter shows near the limit. */
  maxLength?: number | undefined;
  /** More `@` sources (branches, MRs, local files…) on top of the MR's files and people. */
  mention?: Partial<Omit<FileMentionOptions, 'ref' | 'value' | 'setValue' | 'insert' | 'disabled'>>;
  /** Under the box, above the send row; gets the files attached in `local` mode. */
  belowBox?: (files: readonly AttachFile[]) => ReactNode;
  /** More buttons next to Send (e.g. voice input); `append` adds text at the end of the box. */
  tools?: (append: (text: string) => void) => ReactNode;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(initialValue ?? '');
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  const [more, setMore] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [trigger, setTrigger] = useState<ReturnType<typeof triggerAt>>(null);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  // The MR's files load on the first `@`; a Reviews project (`~id`) has none and mentions people only.
  const [wantFiles, setWantFiles] = useState(false);
  const files = useMrMentionFiles(repo, iid ?? 0, wantFiles && iid !== undefined);
  const activateFiles = useCallback(() => setWantFiles(true), []);
  const extraActivate = mentionExtra?.onActivate;
  const hasMrFiles = !repo.startsWith('~') && iid !== undefined;
  const onActivate = useMemo(
    () =>
      hasMrFiles || extraActivate
        ? () => {
            if (hasMrFiles) activateFiles();
            extraActivate?.();
          }
        : undefined,
    [hasMrFiles, extraActivate, activateFiles],
  );
  const blobBase = files.data?.blobBase ?? null;
  const local = filesMode === 'local';
  const attach = useImageAttach({ anyFile: true, max: CHAT_FILES_MAX });
  // `local` (AI chats), as in the cockpit: the attached files and the marks drawn on them are `@`-mentionable, and every
  // known `@` token is highlighted behind the text.
  const attached = useMemo(
    () => (local ? [...attachedTokens(attach.files), ...markTokens(attach.files)] : []),
    [local, attach.files],
  );
  const markColors = useMemo(() => markHexes(attach.files), [attach.files]);
  const markNames = useMemo(() => new Set(markColors.keys()), [markColors]);
  const pieces = useMemo(
    () => (local ? splitMentions(text, markNames) : []),
    [local, text, markNames],
  );
  // Paths Relay can vouch for; until some file list loads, none is underlined as unknown.
  const extraChanged = mentionExtra?.changed;
  const extraRepo = mentionExtra?.repo;
  const known = useMemo(() => {
    const paths = [
      ...(files.data?.changed ?? []).map((c) => c.path),
      ...(files.data?.repo ?? []),
      ...(extraChanged ?? []).map((c) => c.path),
      ...(extraRepo ?? []),
    ];
    return paths.length ? new Set([...paths, ...attached]) : new Set<string>();
  }, [files.data, extraChanged, extraRepo, attached]);
  const layer = useRef<HTMLDivElement>(null);
  // The attached image open large, where it is marked.
  const [previewing, setPreviewing] = useState<string | null>(null);
  const previewFile = attach.files.find((f) => f.id === previewing) ?? null;
  const markCount = useMemo(() => allMarks(attach.files).length, [attach.files]);
  const mention = useFileMention({
    ref,
    value: text,
    setValue: setText,
    people,
    conflicts,
    changed: conflicts ? undefined : files.data?.changed,
    repo: files.data?.repo,
    repoLabel:
      files.data?.repoSource === 'workspace'
        ? t('mention.sections.repoWorkspace')
        : files.data?.repoSource === 'gitlab'
          ? t('mention.sections.repoGitlab')
          : undefined,
    repoTruncated: files.data?.truncated,
    loading: files.isLoading,
    ...mentionExtra,
    ...(local ? { attached } : {}),
    onActivate,
    insert: (item: MentionItem) =>
      item.kind === 'file'
        ? fileInsert === 'path' || item.section === 'attached'
          ? `@${item.path} `
          : fileLink(item.path, blobBase)
        : item.kind === 'person'
          ? `@${item.person.username} `
          : defaultInsert(item),
    disabled: tab !== 'write' || pending,
  });
  const upload = useUpload(repo, iid ?? 0);
  // The repo's MRs (any state) load on the first `!` or preview: `!` suggests the open ones, Preview shows each
  // referenced MR's state. A Reviews project (`~id`) has no MRs. In `local` mode an MR in the text also loads them,
  // so its highlight wears the MR's state.
  const [wantMrs, setWantMrs] = useState(false);
  const mentionsMr = pieces.some((p) => 'mr' in p);
  useEffect(() => {
    if (trigger?.kind === '!' || tab === 'preview' || mentionsMr) setWantMrs(true);
  }, [trigger, tab, mentionsMr]);
  const repoMrs = useRepoMrs(wantMrs && !repo.startsWith('~') ? repo : null);
  const refs = useMemo(
    () =>
      repoMrs.all
        ? Object.fromEntries(
            repoMrs.all.map((m) => [String(m.iid), { iid: m.iid, title: m.title, state: m.state }]),
          )
        : undefined,
    [repoMrs.all],
  );
  const uploading = upload.isPending;

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  // Grow with the text, up to a cap; the box then scrolls.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 420)}px`;
  }, [text, tab]);

  useEffect(() => {
    if (!more) return;
    const close = (e: PointerEvent) => {
      if (!moreRef.current?.contains(e.target as Node)) setMore(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [more]);

  // "Mark again" on an image this chat already sent: the copy lands here and opens to be marked.
  const again = useMarkAgainPending();
  useEffect(() => {
    if (!local || !again.pending) return;
    const file = again.take();
    if (!file) return;
    const added = attach.add([file]);
    if (added[0]) setPreviewing(added[0].id);
    // Only a new image counts; `attach` is read as it is when the image arrives.
  }, [local, again.pending]);

  // `!`: the other open MRs of this repo, newest first. `@` is `mention`. A merged or closed one can still be typed.
  const suggestions = useMemo<MentionItem[]>(() => {
    if (trigger?.kind !== '!') return [];
    const q = trigger.query;
    return (repoMrs.all ?? [])
      .filter((m) => isOpenMr(m) && m.iid !== iid && String(m.iid).startsWith(q))
      .sort((a, b) => b.iid - a.iid)
      .slice(0, 6)
      .map((m) => ({
        kind: 'mr',
        key: String(m.iid),
        iid: m.iid,
        title: m.title,
        state: m.state,
        draft: m.draft,
      }));
  }, [trigger, repoMrs.all, iid]);
  const open = tab === 'write' && suggestions.length > 0;

  const sel = (): Sel => {
    const el = ref.current!;
    return { start: el.selectionStart, end: el.selectionEnd };
  };
  const run = (fn: (v: string, s: Sel) => Edit) => {
    const el = ref.current;
    if (!el) return;
    setTab('write');
    applyEdit(el, fn(el.value, sel()), setText);
  };

  const pick = (s: MentionItem) => {
    const el = ref.current;
    if (!el || !trigger || s.kind !== 'mr') return;
    const caret = el.selectionStart;
    const insert = `!${s.iid} `;
    const e: Edit = {
      from: trigger.from,
      to: caret,
      text: insert,
      selStart: trigger.from + insert.length,
      selEnd: trigger.from + insert.length,
    };
    applyEdit(el, e, setText);
    setTrigger(null);
  };

  /** Any file, as in GitLab: images show inline (`![…]`), the rest become a link (`[…]`) GitLab writes for it. */
  const addFiles = (files: readonly File[]) => {
    if (local) {
      void addLocal(files);
      return;
    }
    const el = ref.current;
    if (!el) return;
    for (const f of files) {
      if (f.size === 0) continue;
      if (f.size > UPLOAD_FILE_MAX_BYTES) {
        setNote(t('shell.upload.fileOver10mb', { name: f.name || t('shell.upload.thatFile') }));
        continue;
      }
      const type = f.type || 'application/octet-stream';
      const image = IMAGE_TYPES.includes(type);
      const filename = safeFilename(f.name || 'pasted', type);
      const marker = `${image ? '!' : ''}[${t('shell.upload.uploadingName', { name: filename })}]()`;
      const s = sel();
      applyEdit(
        el,
        insertBlock(el.value, { start: s.end, end: s.end }, marker, marker.length),
        setText,
      );
      setNote(null);
      upload.mutate(
        { filename, type, file: f },
        {
          onSuccess: (r) => {
            const md = r.markdown ?? '';
            setText((v) => v.replace(marker, md));
            if (r.dryRun) setNote(t('shell.upload.dryRunFile'));
          },
          onError: () => setText((v) => v.replace(marker, '')),
        },
      );
    }
  };

  /** `local` mode: images and text files wait next to the box; binary files (PDF…) are refused here. */
  const addLocal = async (list: readonly File[]) => {
    const ok: File[] = [];
    const refused: string[] = [];
    for (const f of list) {
      if (!f.type.startsWith('image/') && (await looksBinary(f))) refused.push(f.name || '?');
      else ok.push(f);
    }
    if (ok.length) attach.add(ok);
    setNote(
      refused.length ? refused.map((name) => t('chatInput.notText', { name })).join(' ') : null,
    );
  };

  // The marks' legend goes under the text on Send, so it counts toward the limit.
  const length = text.length + (local ? legendRoom(markCount) : 0);
  const tooLong = maxLength !== undefined && length > maxLength;
  const send = () => {
    const body = text.trim();
    if ((!body && !allowEmpty) || pending || uploading || sendDisabled || tooLong) return;
    // Each marked image also sends its marked copy: both count toward the limit.
    if (local && !fitsLimit(attach.files)) {
      setNote(t('cockpit.marks.tooMany', { count: CHAT_FILES_MAX }));
      return;
    }
    onSubmit(
      body,
      () => {
        setText('');
        setTab('write');
        setNote(null);
        if (local) attach.clear();
      },
      local ? attach.files : [],
    );
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mention.onKeyDown(e)) return;
    if (open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = suggestions.length;
        setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pick(suggestions[Math.min(active, suggestions.length - 1)]!);
        return;
      }
      if (e.key === 'Escape') {
        // Close the list, not the drawer around the box.
        e.preventDefault();
        e.stopPropagation();
        setTrigger(null);
        return;
      }
    }
    const mod = IS_MAC ? e.metaKey : e.ctrlKey;
    if (mod && e.key === 'Enter') {
      e.preventDefault();
      send();
    } else if (mod && !e.shiftKey && !e.altKey && ['b', 'i', 'k'].includes(e.key.toLowerCase())) {
      e.preventDefault();
      const k = e.key.toLowerCase();
      run(TOOLS.flat().find((t) => t.keys === `${MOD}${k.toUpperCase()}`)!.run);
    } else if (e.key === 'Escape' && onCancel) {
      e.preventDefault();
      onCancel();
    }
  };

  const syncTrigger = () => {
    const el = ref.current;
    if (!el || el.selectionStart !== el.selectionEnd) return setTrigger(null);
    const t = triggerAt(el.value, el.selectionStart);
    setTrigger(t?.kind === '!' ? t : null);
    setActive(0);
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...e.clipboardData.files];
    if (files.length) {
      e.preventDefault();
      addFiles(files);
    }
  };
  const dz = useDropzone(
    {
      maxBytes: UPLOAD_FILE_MAX_BYTES,
      disabled: pending,
    },
    addFiles,
    setNote,
  );

  const toolBtn =
    'inline-flex size-8 shrink-0 items-center justify-center rounded-control text-muted-foreground transition-[background-color,color,transform] duration-150 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-[0.97] disabled:opacity-40';

  return (
    <div className={cn('grid min-w-0 gap-2', className)}>
      <div
        {...dz.bind}
        className={cn(
          'relative min-w-0 rounded-control border border-input bg-card/60 transition-[border-color,box-shadow] duration-150 focus-within:border-foreground focus-within:ring-1 focus-within:ring-ring',
        )}
      >
        {/* Toolbar: Write / Preview, then the formatting groups. Scrolls sideways on a phone. */}
        <div className="flex min-w-0 items-center gap-1 border-b border-hairline px-1.5 py-1">
          <div role="tablist" aria-label="Comment mode" className="flex shrink-0 items-center">
            {(['write', 'preview'] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={cn(
                  'relative h-8 px-2.5 text-micro font-semibold tracking-[0.06em] uppercase transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  tab === t ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {t}
                {tab === t && (
                  <motion.span
                    layoutId={`${listId}-tab`}
                    className="absolute inset-x-2 -bottom-1 h-px bg-foreground"
                    transition={{ type: 'spring', visualDuration: 0.28, bounce: 0 }}
                  />
                )}
              </button>
            ))}
          </div>
          <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-hairline" />
          <div
            role="toolbar"
            aria-label="Formatting"
            className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
          >
            {TOOLS.map((group, gi) => (
              <div key={gi} className="flex shrink-0 items-center gap-0.5">
                {gi > 0 && <span aria-hidden className="mx-1 h-4 w-px bg-hairline" />}
                {group.map((t) => (
                  <button
                    key={t.label}
                    type="button"
                    className={toolBtn}
                    title={t.keys ? `${t.label} (${t.keys})` : t.label}
                    aria-label={t.label}
                    disabled={pending}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => run(t.run)}
                  >
                    <t.icon className="size-4" aria-hidden />
                  </button>
                ))}
              </div>
            ))}
            <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-hairline" />
            <button
              type="button"
              className={toolBtn}
              title={
                local
                  ? t('chatInput.filesHint', { count: CHAT_FILES_MAX })
                  : t('shell.upload.attachAnyFileHint')
              }
              aria-label={t('shell.upload.attachAnyFile')}
              disabled={pending}
              onClick={() => fileRef.current?.click()}
            >
              <Paperclip className="size-4" aria-hidden />
            </button>
            <button
              type="button"
              className={toolBtn}
              title={t('mention.buttonHint')}
              aria-label={t('mention.button')}
              disabled={pending}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setTab('write');
                mention.openFromButton();
              }}
            >
              <AtSign className="size-4" aria-hidden />
            </button>
            <input
              ref={fileRef}
              type="file"
              multiple
              hidden
              {...(local
                ? { accept: 'image/*,text/*,.md,.log,.json,.yaml,.yml,.csv,.xml,.txt' }
                : {})}
              onChange={(e) => {
                addFiles([...(e.target.files ?? [])]);
                e.target.value = '';
              }}
            />
          </div>
          <div ref={moreRef} className="relative shrink-0">
            <button
              type="button"
              className={cn(toolBtn, 'w-auto gap-0.5 px-1.5', more && 'bg-accent text-foreground')}
              title="More options"
              aria-label="More options"
              aria-haspopup="menu"
              aria-expanded={more}
              disabled={pending}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setMore((m) => !m)}
            >
              <Plus className="size-4" aria-hidden />
            </button>
            <AnimatePresence>
              {more && (
                <motion.div
                  role="menu"
                  variants={FADE_RISE}
                  initial="hidden"
                  animate="shown"
                  exit="gone"
                  className="absolute top-full right-0 z-30 mt-1.5 grid w-52 origin-top-right gap-0.5 rounded-sheet border border-hairline bg-popover p-1 shadow-float"
                >
                  {MORE.map((m) => (
                    <button
                      key={m.label}
                      type="button"
                      role="menuitem"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setMore(false);
                        run(m.run);
                      }}
                      className="rounded-control px-2.5 py-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                    >
                      {m.label}
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {tab === 'write' ? (
          <div className="relative">
            <div className="relative">
              {/* `local`: the known `@` tokens, highlighted on a layer laid out exactly like the textarea. */}
              {local && (
                <div
                  ref={layer}
                  aria-hidden
                  className="pointer-events-none absolute inset-0 overflow-hidden px-3 py-2.5 text-sm leading-relaxed break-words whitespace-pre-wrap text-transparent select-none"
                >
                  <MentionMarks
                    pieces={pieces}
                    known={known}
                    mention={{
                      figma: mentionExtra?.figma,
                      mrs: mentionExtra?.mrs ?? repoMrs.all,
                      mrLookup: mentionExtra?.mrLookup ?? repoMrs.byIid,
                      branches: mentionExtra?.branches,
                    }}
                    marks={markColors}
                  />
                  {text.endsWith('\n') && ' '}
                </div>
              )}
              <textarea
                ref={ref}
                value={text}
                onScroll={(e) => {
                  if (layer.current) layer.current.scrollTop = e.currentTarget.scrollTop;
                }}
                onChange={(e) => {
                  setText(e.target.value);
                  requestAnimationFrame(syncTrigger);
                }}
                onKeyDown={onKeyDown}
                onKeyUp={(e) => {
                  if (
                    e.key === 'ArrowLeft' ||
                    e.key === 'ArrowRight' ||
                    e.key === 'Home' ||
                    e.key === 'End'
                  )
                    syncTrigger();
                }}
                onClick={() => {
                  syncTrigger();
                  mention.sync();
                }}
                onSelect={mention.sync}
                onBlur={() => {
                  setTimeout(() => setTrigger(null), 120);
                  mention.inputProps.onBlur();
                }}
                onPaste={onPaste}
                placeholder={placeholder}
                aria-label={placeholder}
                disabled={pending}
                {...(maxLength !== undefined ? { maxLength } : {})}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={open || mention.open}
                aria-controls={open ? listId : mention.inputProps['aria-controls']}
                aria-activedescendant={
                  open ? `${listId}-${active}` : mention.inputProps['aria-activedescendant']
                }
                className={cn(
                  'block max-h-[420px] min-h-24 w-full resize-none bg-transparent px-3 py-2.5 text-sm leading-relaxed outline-none placeholder:text-muted-foreground disabled:opacity-60',
                  // No scrollbar: it would narrow the text and the highlights behind it would wrap differently.
                  local && 'relative overflow-y-auto [scrollbar-width:none]',
                )}
              />
            </div>
            <MentionMenu
              open={open}
              locate={(i) =>
                ref.current
                  ? { ...caretPoint(ref.current, i), box: ref.current.getBoundingClientRect() }
                  : null
              }
              caret={trigger?.from ?? 0}
              listId={listId}
              query=""
              sections={[{ id: 'mrs', label: t('mention.sections.mrs'), items: suggestions }]}
              active={Math.min(active, suggestions.length - 1)}
              status={null}
              onPick={pick}
              onHover={setActive}
            />
            {mention.menu}
            <ImageSizer
              text={text}
              repo={repo}
              disabled={pending}
              onResize={(img, width) => {
                const el = ref.current;
                if (!el) return;
                const md = sizedImage(img, width);
                applyEdit(
                  el,
                  {
                    from: img.start,
                    to: img.end,
                    text: md,
                    selStart: img.start + md.length,
                    selEnd: img.start + md.length,
                  },
                  setText,
                );
              }}
            />
          </div>
        ) : (
          <div className="min-h-24 px-3 py-2.5">
            {text.trim() ? (
              <Markdown source={text} repo={repo} {...(refs ? { refs } : {})} />
            ) : (
              <p className="text-sm text-muted-foreground">Nothing to preview.</p>
            )}
          </div>
        )}

        {local && attach.files.length > 0 && (
          <div className="border-t border-hairline px-3 py-2">
            <AttachmentList
              files={attach.files}
              onRemove={attach.remove}
              disabled={pending}
              {...(pending ? {} : { onPreview: setPreviewing })}
            />
          </div>
        )}
        {local && (
          <ImagePreview
            open={!!previewFile}
            onOpenChange={(o) => !o && setPreviewing(null)}
            src={previewFile?.preview ?? null}
            name={previewFile?.file.name || t('shell.upload.pastedImage')}
            marking={
              previewFile
                ? {
                    marks: previewFile.marks ?? [],
                    onChange: (marks) => attach.setMarks(previewFile.id, marks),
                    nextId: (c) =>
                      nextMarkId(allMarks(attach.files), c, t(`cockpit.marks.color.${c}`)),
                  }
                : undefined
            }
          />
        )}

        <DropOverlay
          drag={dz.drag}
          title={t('shell.dropzone.attach')}
          hint={local ? t('chatInput.dropHint') : t('shell.upload.anyFileHint')}
        />
      </div>
      {belowBox?.(local ? attach.files : [])}

      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto text-xs text-muted-foreground">
          {uploading
            ? t('shell.upload.uploadingFile')
            : local
              ? t('chatInput.hint', { send: SEND_HINT })
              : t('shell.upload.composerHint', { send: SEND_HINT })}
        </span>
        {maxLength !== undefined && length > maxLength * 0.8 && (
          <span
            className={cn(
              'text-xs tabular-nums',
              tooLong ? 'text-destructive' : 'text-muted-foreground',
            )}
          >
            {t('chatInput.length', {
              n: length.toLocaleString(),
              max: maxLength.toLocaleString(),
            })}
          </span>
        )}
        {tools?.((more) => setText((prev) => (prev ? `${prev} ${more}` : more)))}
        {onCancel && (
          <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          disabled={
            pending || uploading || sendDisabled || tooLong || (!allowEmpty && !text.trim())
          }
          onClick={send}
        >
          {pending ? 'Sending…' : submitLabel}
        </Button>
      </div>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      {local && attach.error && <p className="text-xs text-destructive">{attach.error}</p>}
      {[upload.error, error].map(
        (e, i) =>
          e != null && (
            <Alert key={i} variant="destructive">
              <AlertTitle>{i === 0 ? 'Image upload failed' : 'Sending failed'}</AlertTitle>
              <AlertDescription>{describeError(e)}</AlertDescription>
            </Alert>
          ),
      )}
    </div>
  );
}
