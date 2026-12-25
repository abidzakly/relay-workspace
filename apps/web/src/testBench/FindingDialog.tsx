import { AtSign, Bug, CornerDownRight, Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import {
  FINDING_IMAGES_MAX,
  FINDING_SEVERITIES,
  markJson,
  type AcItem,
  type Finding,
  type FindingImage,
  type FindingSeverity,
  type KeepImage,
  type Mark,
} from '@relay/shared';
import { Dropdown } from '@/components/Dropdown';
import { ImageStrip } from '@/components/attach/ImageStrip';
import { useImageAttach } from '@/components/attach/useImageAttach';
import { DropOverlay } from '@/components/dropzone/DropOverlay';
import {
  FigmaLinksField,
  figmaLinksOf,
  figmaMentionsOf,
  figmaRowsOf,
  figmaRowsProblem,
} from '@/components/figma/FigmaLinksField';
import { MentionField, type MentionFieldHandle } from '@/components/mention/MentionField';
import { useWsMention } from '@/components/mention/useWsMention';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/loading';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { toAttachments } from '@/cockpit/attachments';
import { MARK_HEX, allMarks, attachMarks, markedUpload } from '@/cockpit/marks';
import { describeError } from '@/lib/api';
import { findingImageUrl, useAddFinding, useUpdateFinding } from '@/lib/testBenchApi';

/**
 * Log or edit a finding. Kept in this app: it never creates a Notion issue (that stays QA's job).
 * Ported in spirit from dashboard-qa `IssueDialog.tsx`, with the fields a fix prompt needs.
 * Text fields take `@` mentions (repo files, and files on this computer); images ride along for Fix with AI. Marks
 * drawn on an image are `@`-mentionable in every text field, and kept with the image so they can be edited later.
 * Only the title is open at first: the other text boxes open from their "+" buttons (or when they have text).
 */

const NO_AC = '__none';

const FOLDS = ['description', 'steps', 'expected', 'actual'] as const;
type Fold = (typeof FOLDS)[number];

/** A collapsed text box's "+" button, like "Add Figma link". */
function AddFieldButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={onClick}>
      <Plus className="size-3.5" aria-hidden />
      {children}
    </Button>
  );
}

export function FindingDialog({
  repo,
  branch,
  ac,
  open,
  onOpenChange,
  editing,
  defaultAcKey,
  parent = null,
  wsId,
  prefill,
  initialFiles,
  originSession,
  onSaved,
  notice,
}: {
  repo: string;
  branch: string;
  ac: AcItem[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: Finding | null;
  defaultAcKey: string | null;
  /** New finding logged as a follow-up of this fixed one; saving it fails its regression check. */
  parent?: Finding | null;
  /** The repo's cockpit workspace: its files feed the `@` list. */
  wsId: string | null;
  /** A new finding filled in already (proposed by a Cockpit session); everything stays editable. */
  prefill?: Partial<
    Pick<Finding, 'title' | 'severity' | 'description' | 'steps' | 'expected' | 'actual'>
  >;
  /** Images to start with (removable), e.g. ones attached in the Cockpit chat. */
  initialFiles?: readonly File[];
  /** The Cockpit session the finding comes from: the bench links back to it. */
  originSession?: string;
  /** After a save, with the finding as saved. */
  onSaved?: (f: Finding) => void;
  /** A note over the form (e.g. images the agent named that could not be found). */
  notice?: string | undefined;
}) {
  const { t } = useTranslation();
  const add = useAddFinding(repo, branch);
  const update = useUpdateFinding(repo, branch);
  const [title, setTitle] = useState(editing?.title ?? prefill?.title ?? '');
  const [severity, setSeverity] = useState<FindingSeverity>(
    editing?.severity ?? parent?.severity ?? prefill?.severity ?? 'major',
  );
  const [acKey, setAcKey] = useState<string>(editing?.acKey ?? defaultAcKey ?? NO_AC);
  const [description, setDescription] = useState(
    editing?.description ?? parent?.description ?? prefill?.description ?? '',
  );
  const [steps, setSteps] = useState(editing?.steps ?? parent?.steps ?? prefill?.steps ?? '');
  const [expected, setExpected] = useState(
    editing?.expected ??
      parent?.expected ??
      prefill?.expected ??
      (defaultAcKey ? (ac.find((a) => a.key === defaultAcKey)?.text ?? '') : ''),
  );
  const [actual, setActual] = useState(editing?.actual ?? prefill?.actual ?? '');
  const [figma, setFigma] = useState(() => figmaRowsOf(editing?.figma ?? parent?.figma));
  const [kept, setKept] = useState<FindingImage[]>(editing?.images ?? []);
  /** Kept images whose marks were changed here: their marks and marked copy are sent again. */
  const [remarked, setRemarked] = useState<ReadonlySet<string>>(new Set());
  const attach = useImageAttach({ max: FINDING_IMAGES_MAX, used: kept.length });
  const files = attach.files;
  // Images handed in (from the Cockpit chat) are added once, as if pasted: removable and markable.
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !initialFiles?.length) return;
    seeded.current = true;
    attach.add(initialFiles);
    // Once, on open: `attach` changes with every file it holds.
  }, [initialFiles]);
  const [encoding, setEncoding] = useState(false);
  // What the form opened with: closing asks first only when something differs from it.
  const [initial] = useState(() => ({
    title,
    severity,
    acKey,
    description,
    steps,
    expected,
    actual,
    figma: JSON.stringify(figmaLinksOf(figma)),
  }));
  const dirty =
    title !== initial.title ||
    severity !== initial.severity ||
    acKey !== initial.acKey ||
    description !== initial.description ||
    steps !== initial.steps ||
    expected !== initial.expected ||
    actual !== initial.actual ||
    JSON.stringify(figmaLinksOf(figma)) !== initial.figma ||
    files.length > 0 ||
    remarked.size > 0 ||
    kept.length !== (editing?.images.length ?? 0);
  // A box with text starts open (edit, follow-up); the others wait behind their "+" button.
  const [opened, setOpened] = useState<ReadonlySet<Fold>>(
    () =>
      new Set(FOLDS.filter((f) => ({ description, steps, expected, actual })[f].trim().length > 0)),
  );
  const fieldRefs = useRef<Partial<Record<Fold, MentionFieldHandle | null>>>({});
  const openField = (f: Fold) => {
    setOpened((cur) => new Set([...cur, f]));
    // Focus once it is rendered.
    requestAnimationFrame(() => fieldRefs.current[f]?.focus());
  };
  const { confirm, confirmDialog } = useConfirm();
  const requestClose = () => {
    if (!dirty) return onOpenChange(false);
    void confirm({
      title: t('testBench.findingDialog.discardTitle'),
      description: t('testBench.findingDialog.discardBody'),
      confirmLabel: t('testBench.findingDialog.discard'),
      destructive: true,
    }).then((ok) => ok && onOpenChange(false));
  };
  const ws = useWsMention(wsId);
  const figmaMentions = useMemo(() => figmaMentionsOf(figma), [figma]);
  // Every mark of the finding, saved and new: `@`-mentionable and painted in its colour in every text field.
  const marks = useMemo(
    () => [...kept.flatMap((i) => i.marks ?? []), ...allMarks(files)],
    [kept, files],
  );
  const markColors = useMemo(() => new Map(marks.map((m) => [m.id, MARK_HEX[m.color]])), [marks]);
  const mention = useMemo(
    () => ({ ...ws, figma: figmaMentions, attached: attachMarks(marks) }),
    [ws, figmaMentions, marks],
  );
  const figmaProblem = figmaRowsProblem(figma);
  const canSave = title.trim().length >= 3 && !figmaProblem;

  const pending = add.isPending || update.isPending || encoding;
  const error = add.error ?? update.error;
  const markProps = { mention, marks: markColors };
  const setKeptMarks = (id: string, m: Mark[]) => {
    setKept((cur) => cur.map((i) => (i.id === id ? { ...i, marks: m.map(markJson) } : i)));
    setRemarked((cur) => new Set([...cur, id]));
  };

  const [encodeError, setEncodeError] = useState<string | null>(null);
  const submit = async () => {
    setEncoding(true);
    setEncodeError(null);
    let images;
    let keepImages: KeepImage[];
    try {
      // Each marked image goes with its marks and a copy that shows them (drawn here: the server has no canvas).
      const plain = files.length ? await toAttachments(files) : [];
      images = files.length
        ? await Promise.all(
            plain.map(async (a, n) => {
              const f = files[n]!;
              const m = f.marks?.length ? await markedUpload(f.file, f.marks) : null;
              return m ? { ...a, ...m } : a;
            }),
          )
        : undefined;
      keepImages = await Promise.all(
        kept.map(async (img): Promise<KeepImage> => {
          if (!remarked.has(img.id) || !editing) return img.id;
          const res = await fetch(findingImageUrl(editing.id, img.id));
          if (!res.ok)
            throw new Error(t('testBench.findingDialog.imageUnreadable', { name: img.name }));
          const m = await markedUpload(await res.blob(), img.marks ?? []);
          return { id: img.id, ...(m ?? { marks: [] }) };
        }),
      );
    } catch (e) {
      setEncodeError(e instanceof Error ? e.message : String(e));
      return;
    } finally {
      setEncoding(false);
    }
    const finding = {
      title: title.trim(),
      severity,
      acKey: acKey === NO_AC ? null : acKey,
      description,
      steps,
      expected,
      actual,
      figma: figmaLinksOf(figma),
      ...(images ? { images } : {}),
    };
    const done = {
      onSuccess: (f: Finding) => {
        onOpenChange(false);
        onSaved?.(f);
      },
    };
    if (editing) {
      update.mutate({ id: editing.id, patch: { ...finding, keepImages } }, done);
    } else
      add.mutate(
        {
          ...finding,
          ...(parent ? { parentId: parent.id } : {}),
          ...(originSession ? { originSession } : {}),
        },
        done,
      );
  };

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : requestClose())}>
      <DialogContent
        className="max-w-xl"
        // Escape with the @ file list open closes the list, not the dialog.
        onEscapeKeyDown={(e) => {
          const el = document.activeElement;
          if (
            el?.getAttribute('role') === 'combobox' &&
            el.getAttribute('aria-expanded') === 'true'
          )
            e.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bug className="size-5" />{' '}
            {editing
              ? t('testBench.findingDialog.titleEdit')
              : parent
                ? t('testBench.findingDialog.titleFollowUp')
                : t('testBench.findingDialog.titleNew')}
          </DialogTitle>
          <DialogDescription>{t('testBench.findingDialog.description')}</DialogDescription>
        </DialogHeader>
        {notice && (
          <p className="rounded-surface border border-warning/40 bg-warning/10 p-2 text-xs">
            {notice}
          </p>
        )}
        {parent && (
          <div className="flex items-start gap-2 rounded-surface border border-destructive/30 bg-destructive/5 p-3 text-sm">
            <CornerDownRight aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
            <p className="min-w-0 [overflow-wrap:anywhere]">
              <Trans
                i18nKey="testBench.findingDialog.followUpOf"
                values={{ title: parent.title }}
                components={{ b: <span className="font-medium" /> }}
              />{' '}
              <span className="text-muted-foreground">
                {t('testBench.findingDialog.followUpNote')}
              </span>
            </p>
          </div>
        )}
        <form
          className="relative grid gap-3 rounded-surface"
          onPaste={attach.onPaste}
          {...attach.bind}
          onSubmit={(e) => {
            e.preventDefault();
            if (canSave && !pending) void submit();
          }}
        >
          <DropOverlay
            drag={attach.drag}
            title={t('shell.dropzone.attach')}
            hint={t('testBench.findingDialog.imagesHint', { count: FINDING_IMAGES_MAX })}
          />
          <div className="grid gap-1.5">
            <Label htmlFor="finding-title">{t('testBench.findingDialog.what')}</Label>
            <MentionField
              id="finding-title"
              value={title}
              // One line: Enter saves, a pasted line break becomes a space.
              onValueChange={(v) => setTitle(v.replace(/\s*\n\s*/g, ' '))}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }}
              maxLength={200}
              rows={1}
              className="min-h-9 resize-none"
              placeholder={t('testBench.findingDialog.whatPlaceholder')}
              {...markProps}
              autoFocus
            />
          </div>
          {opened.has('description') && (
            <div className="grid gap-1.5">
              <Label htmlFor="finding-description">{t('testBench.findingDialog.details')}</Label>
              <MentionField
                ref={(h) => {
                  fieldRefs.current.description = h;
                }}
                id="finding-description"
                value={description}
                onValueChange={setDescription}
                maxLength={4000}
                rows={3}
                className="min-h-20"
                placeholder={t('testBench.findingDialog.detailsPlaceholder')}
                {...markProps}
              />
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label>{t('testBench.findingDialog.severity')}</Label>
              <Dropdown
                label={t('testBench.findingDialog.severity')}
                width="full"
                value={severity}
                onChange={setSeverity}
                options={FINDING_SEVERITIES.map((s) => ({
                  value: s,
                  label: s[0]!.toUpperCase() + s.slice(1),
                  ...(s === 'blocker'
                    ? { hint: t('testBench.findingDialog.severityBlockerHint') }
                    : {}),
                }))}
              />
            </div>
            <div className="grid gap-1.5">
              <Label>{t('testBench.findingDialog.ac')}</Label>
              <Dropdown
                label={t('testBench.findingDialog.ac')}
                width="full"
                searchable={ac.length > 8}
                value={acKey}
                onChange={setAcKey}
                options={[
                  { value: NO_AC, label: t('testBench.findingDialog.acNone') },
                  ...ac.map((a) => ({ value: a.key, label: a.text })),
                ]}
              />
            </div>
          </div>
          {opened.has('steps') && (
            <div className="grid gap-1.5">
              <div className="flex items-center gap-2">
                <Label htmlFor="finding-steps" className="flex-1">
                  {t('testBench.findingDialog.steps')}
                </Label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-1.5"
                  aria-label={t('testBench.findingDialog.mention')}
                  title={t('testBench.findingDialog.mentionHint')}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => fieldRefs.current.steps?.mention()}
                >
                  <AtSign className="size-3.5" aria-hidden />
                </Button>
              </div>
              <MentionField
                ref={(h) => {
                  fieldRefs.current.steps = h;
                }}
                id="finding-steps"
                value={steps}
                onValueChange={setSteps}
                maxLength={4000}
                rows={3}
                className="min-h-20"
                placeholder={t('testBench.findingDialog.stepsPlaceholder')}
                {...markProps}
              />
            </div>
          )}
          {(opened.has('expected') || opened.has('actual')) && (
            <div className="grid gap-3 sm:grid-cols-2">
              {opened.has('expected') && (
                <div className="grid gap-1.5">
                  <Label htmlFor="finding-expected">{t('testBench.findingDialog.expected')}</Label>
                  <MentionField
                    ref={(h) => {
                      fieldRefs.current.expected = h;
                    }}
                    id="finding-expected"
                    value={expected}
                    onValueChange={setExpected}
                    maxLength={2000}
                    rows={2}
                    className="min-h-16"
                    {...markProps}
                  />
                </div>
              )}
              {opened.has('actual') && (
                <div className="grid gap-1.5">
                  <Label htmlFor="finding-actual">{t('testBench.findingDialog.actual')}</Label>
                  <MentionField
                    ref={(h) => {
                      fieldRefs.current.actual = h;
                    }}
                    id="finding-actual"
                    value={actual}
                    onValueChange={setActual}
                    maxLength={2000}
                    rows={2}
                    className="min-h-16"
                    {...markProps}
                  />
                </div>
              )}
            </div>
          )}
          {FOLDS.some((f) => !opened.has(f)) && (
            <div className="flex flex-wrap gap-1.5">
              {FOLDS.filter((f) => !opened.has(f)).map((f) => (
                <AddFieldButton key={f} onClick={() => openField(f)}>
                  {t(`testBench.findingDialog.add.${f}`)}
                </AddFieldButton>
              ))}
            </div>
          )}
          <p className="text-2xs text-muted-foreground">
            {t('testBench.findingDialog.mentionHint')}
          </p>

          <FigmaLinksField
            value={figma}
            onChange={setFigma}
            disabled={pending}
            hint={t('testBench.findingDialog.figmaHint')}
          />

          <ImageStrip
            attach={attach}
            disabled={pending}
            markable
            kept={kept.map((img) => ({
              id: img.id,
              name: img.name,
              src: findingImageUrl(editing!.id, img.id),
              ...(img.marks ? { marks: img.marks } : {}),
            }))}
            onRemoveKept={(id) => setKept((k) => k.filter((x) => x.id !== id))}
            onKeptMarks={setKeptMarks}
            hint={t('testBench.findingDialog.imagesMarkHint', { count: FINDING_IMAGES_MAX })}
          >
            {editing?.imagesCleaned && (
              <p className="text-2xs text-muted-foreground">
                {t('testBench.findingDialog.imagesCleaned')}
              </p>
            )}
          </ImageStrip>

          {(encodeError ?? error) && (
            <p className="text-sm text-destructive">{encodeError ?? describeError(error)}</p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={requestClose}>
              {t('testBench.findingDialog.cancel')}
            </Button>
            <Button type="submit" disabled={pending || !canSave}>
              {pending && <Spinner className="size-4" />}
              {editing ? t('testBench.findingDialog.save') : t('testBench.findingDialog.log')}
            </Button>
          </DialogFooter>
        </form>
        {confirmDialog}
      </DialogContent>
    </Dialog>
  );
}
