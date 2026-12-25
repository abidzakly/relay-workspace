import { ChevronLeft, ChevronRight, FileText, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BranchFiles, BranchFilesCheck } from '@relay/shared';
import { Spinner } from '@/components/loading';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { RichBox } from '@/components/richComposer/RichBox';
import { minifyJsonBlocks } from '@/components/richComposer/markdown';
import { baseName } from '@/components/mention/mentionParse';
import { cn } from '@/lib/utils';

/**
 * Prompt versions in the chat, like Claude and ChatGPT: a sent message can be edited (the agent continues from the
 * new text), and `‹ 1/2 ›` under it switches between its versions, each with its own replies (`promptBranches.ts`).
 */

/** `‹ 2/3 ›` under a message with more than one version. */
export function VersionSwitch({
  version,
  of,
  busy,
  onSwitch,
}: {
  version: number;
  of: number;
  busy: boolean;
  onSwitch: (version: number) => void;
}) {
  const { t } = useTranslation();
  const arrow =
    'grid size-6 place-items-center rounded-control text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40';
  return (
    <span
      className="inline-flex items-center gap-0.5 text-xs text-muted-foreground tabular-nums"
      aria-label={t('cockpit.edit.version', { n: version, of })}
    >
      <button
        type="button"
        className={arrow}
        disabled={busy || version <= 1}
        onClick={() => onSwitch(version - 1)}
        aria-label={t('cockpit.edit.prev')}
        title={t('cockpit.edit.prev')}
      >
        <ChevronLeft className="size-3.5" aria-hidden />
      </button>
      {busy ? <Spinner className="size-3" aria-hidden /> : `${version}/${of}`}
      <button
        type="button"
        className={arrow}
        disabled={busy || version >= of}
        onClick={() => onSwitch(version + 1)}
        aria-label={t('cockpit.edit.next')}
        title={t('cockpit.edit.next')}
      >
        <ChevronRight className="size-3.5" aria-hidden />
      </button>
    </span>
  );
}

/** A sent message opened for editing: its text, and the files it had (each can be left out). */
export function EditBox({
  initial,
  paths,
  working,
  onCancel,
  onSave,
}: {
  initial: string;
  paths: readonly string[];
  working: boolean;
  onCancel: () => void;
  /** Resolves false when it failed (the box stays open). */
  onSave: (text: string, keepPaths: string[]) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(initial);
  const [kept, setKept] = useState<readonly string[]>(paths);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    // JSON goes minified, as from the composer.
    const ok = await onSave(minifyJsonBlocks(text), [...kept]);
    // Closed on success by the parent; left open (and usable again) when it failed.
    if (!ok) setBusy(false);
  };
  return (
    <div className="grid gap-2">
      <RichBox
        autoFocus
        ariaLabel={t('cockpit.edit.label')}
        value={text}
        disabled={busy}
        onChange={setText}
        onSubmit={() => void save()}
        onEscape={onCancel}
        boxClassName="bg-card"
        className="min-h-[5.25rem] text-base leading-7"
      />
      {kept.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {kept.map((p) => (
            <li
              key={p}
              className="inline-flex max-w-56 items-center gap-1.5 rounded-control border border-hairline bg-card py-1 pr-1 pl-2 text-xs text-muted-foreground"
            >
              <FileText className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate" title={p}>
                {sentFileName(p)}
              </span>
              <button
                type="button"
                disabled={busy}
                className="grid size-5 place-items-center rounded-control hover:bg-accent hover:text-foreground"
                aria-label={t('cockpit.edit.removeFile', { name: sentFileName(p) })}
                title={t('cockpit.edit.removeFile', { name: sentFileName(p) })}
                onClick={() => setKept((k) => k.filter((x) => x !== p))}
              >
                <X className="size-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        {t('cockpit.edit.hint')} {working && t('cockpit.edit.workingHint')}
      </p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
          {t('cockpit.edit.cancel')}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={busy || !text.trim()}
          aria-busy={busy}
          onClick={() => void save()}
        >
          {busy && <Spinner className="size-3.5" aria-hidden />}
          {t(busy ? 'cockpit.edit.sending' : 'cockpit.edit.send')}
        </Button>
      </div>
    </div>
  );
}

/** A saved file's name as the user knew it: `user-2-shot.png` → `shot.png`. */
const sentFileName = (path: string) => baseName(path).replace(/^user-\d+-/, '');

/** Whether going back to that point would change anything in the files: only then the dialog asks. */
export const filesDiffer = (c: BranchFilesCheck): boolean =>
  c.available && (c.dirty || c.dropped > 0 || c.restored > 0);

/**
 * What happens to the working copy when the conversation goes back: keep it, bring the files back, or move the
 * branch back too (offered only when commits differ and the branch is not the default one).
 */
export function FilesDialog({
  check,
  why,
  onPick,
  onCancel,
}: {
  check: BranchFilesCheck | null;
  why: 'edit' | 'switch';
  onPick: (files: BranchFiles) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [pick, setPick] = useState<BranchFiles>('restore');
  const commits = !!check && (check.dropped > 0 || check.restored > 0);
  const branch = check?.branch ?? 'HEAD';
  const options: { value: BranchFiles; label: string; hint: string; disabled?: boolean }[] = [
    { value: 'keep', label: t('cockpit.edit.files.keep'), hint: t('cockpit.edit.files.keepHint') },
    {
      value: 'restore',
      label: t('cockpit.edit.files.restore'),
      hint: t('cockpit.edit.files.restoreHint'),
    },
  ];
  if (commits) {
    options.push({
      value: 'reset',
      label: t('cockpit.edit.files.reset', { branch }),
      hint: check.canReset
        ? t('cockpit.edit.files.resetHint')
        : t('cockpit.edit.files.resetDefault', { branch }),
      disabled: !check.canReset,
    });
  }
  return (
    <Dialog open={!!check} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t(why === 'edit' ? 'cockpit.edit.files.titleEdit' : 'cockpit.edit.files.titleSwitch')}
          </DialogTitle>
          <DialogDescription>
            {t(
              why === 'edit'
                ? 'cockpit.edit.files.description'
                : 'cockpit.edit.files.descriptionSwitch',
            )}
          </DialogDescription>
        </DialogHeader>
        {check && (
          <ul className="grid gap-1 text-sm text-muted-foreground">
            {check.dirty && <li>{t('cockpit.edit.files.dirty')}</li>}
            {check.dropped > 0 && (
              <li>{t('cockpit.edit.files.dropped', { count: check.dropped })}</li>
            )}
            {check.restored > 0 && (
              <li>{t('cockpit.edit.files.restored', { count: check.restored })}</li>
            )}
          </ul>
        )}
        <div role="radiogroup" className="grid gap-2">
          {options.map((o) => (
            <label
              key={o.value}
              className={cn(
                'flex cursor-pointer gap-3 rounded-control border border-hairline px-3 py-2.5 has-checked:border-foreground',
                o.disabled && 'cursor-not-allowed opacity-50',
              )}
            >
              <input
                type="radio"
                name="branch-files"
                className="mt-1"
                value={o.value}
                checked={pick === o.value}
                disabled={o.disabled}
                onChange={() => setPick(o.value)}
              />
              <span className="grid gap-0.5">
                <span className="text-sm font-medium">{o.label}</span>
                <span className="text-xs text-muted-foreground">{o.hint}</span>
              </span>
            </label>
          ))}
        </div>
        {pick === 'reset' && check?.pushed && (
          <p className="text-sm text-destructive">{t('cockpit.edit.files.pushed')}</p>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onCancel}>
            {t('cockpit.edit.cancel')}
          </Button>
          <Button type="button" onClick={() => onPick(pick)}>
            {t('cockpit.edit.files.go')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
