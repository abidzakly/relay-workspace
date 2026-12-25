import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ImageMarker } from './ImageMarker';
import type { Mark, MarkColor } from './marks';

/**
 * An attached image, large. Before sending (`marking` set) it can be marked; a sent one is only shown, with
 * `actions` such as "Mark again" under it.
 */
export function ImagePreview({
  open,
  onOpenChange,
  src,
  name,
  marking,
  actions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  src: string | null;
  name: string;
  marking?:
    | {
        marks: readonly Mark[];
        onChange: (marks: Mark[]) => void;
        nextId: (color: MarkColor) => string;
      }
    | undefined;
  actions?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[94dvh] overflow-y-auto sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle className="truncate">{name}</DialogTitle>
          <DialogDescription>
            {marking ? t('cockpit.marks.description') : t('cockpit.marks.sentDescription')}
          </DialogDescription>
        </DialogHeader>
        {src &&
          (marking ? (
            <ImageMarker
              src={src}
              alt={name}
              marks={marking.marks}
              onChange={marking.onChange}
              nextId={marking.nextId}
            />
          ) : (
            <div className="grid place-items-center rounded-surface bg-muted/40 p-2">
              <img
                src={src}
                alt={name}
                className="block max-h-[75dvh] w-auto max-w-full object-contain"
              />
            </div>
          ))}
        <DialogFooter>
          {actions}
          <Button
            type="button"
            variant={actions ? 'ghost' : 'default'}
            onClick={() => onOpenChange(false)}
          >
            {t('cockpit.marks.done')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
