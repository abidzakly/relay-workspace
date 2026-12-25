import { AtSign } from 'lucide-react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { RichBox } from '@/components/richComposer/RichBox';
import type { RichFieldHandle, RichFieldProps } from '@/components/richComposer/RichField';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

type Mention = RichFieldProps['mention'];

/**
 * The brief's instructions in a large editor, over the Start dialog. It edits the same text as the small field (no copy
 * to sync): closing it keeps everything. Esc, ⌘/Ctrl+Enter and Done close it.
 */
export function InstructionsEditorDialog({
  open,
  onClose,
  value,
  onValueChange,
  mention,
  placeholder,
  title,
  disabled,
  returnFocus,
}: {
  open: boolean;
  onClose: () => void;
  value: string;
  onValueChange: (v: string) => void;
  mention: Mention;
  placeholder: string;
  /** The card the instructions are for, when there is one. */
  title?: string | undefined;
  disabled?: boolean | undefined;
  /** Where focus goes once it closes (the small field), in place of the button that opened it. */
  returnFocus?: () => void;
}) {
  const { t } = useTranslation();
  const field = useRef<RichFieldHandle>(null);
  const trimmed = value.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="flex h-[90dvh] max-w-none flex-col gap-3 sm:max-w-5xl"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          field.current?.focus();
        }}
        onCloseAutoFocus={(e) => {
          if (!returnFocus) return;
          e.preventDefault();
          returnFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('cockpit.brief.editorTitle')}</DialogTitle>
          {title && (
            <DialogDescription className="truncate">
              {t('cockpit.brief.editorFor', { title })}
            </DialogDescription>
          )}
        </DialogHeader>
        <RichBox
          ref={field}
          value={value}
          onChange={onValueChange}
          disabled={disabled}
          placeholder={placeholder}
          boxClassName="flex min-h-0 flex-1 flex-col overflow-y-auto"
          className="max-h-none min-h-full text-base text-foreground"
          mention={mention}
          onSubmit={onClose}
        />
        <DialogFooter className="items-center sm:justify-between">
          <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2"
              disabled={disabled}
              aria-label={t('mention.button')}
              title={t('mention.buttonHint')}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => field.current?.mention()}
            >
              <AtSign className="size-3.5" aria-hidden />
            </Button>
            <span>
              {t('cockpit.brief.words', { count: words })} ·{' '}
              {t('cockpit.brief.chars', { count: value.length })}
            </span>
          </div>
          <Button type="button" onClick={onClose} title={t('cockpit.brief.doneHint')}>
            {t('cockpit.brief.done')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
