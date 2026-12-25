import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

/** A portalled dropdown menu (`Dropdown`) is not "outside" the dialog it was opened from. */
const inFloatingMenu = (e: Event) =>
  e.target instanceof Element && e.target.closest('[data-floating-menu]') !== null;

/**
 * The same for focus: an open dialog traps focus inside itself, so it pulled focus straight back from a portalled
 * menu's own field (the filter box of a searchable `Dropdown`), and typing went nowhere. Focus moving into such a menu
 * is hidden from the trap. Installed once; it does nothing while no dialog is open.
 */
if (typeof window !== 'undefined') {
  const intoFloatingMenu = (e: FocusEvent) => {
    const to = e.type === 'focusin' ? e.target : e.relatedTarget;
    if (!(to instanceof Element) || to.closest('[data-floating-menu]') === null) return;
    if (document.querySelector('[role="dialog"][data-state="open"]')) e.stopImmediatePropagation();
  };
  window.addEventListener('focusin', intoFloatingMenu, true);
  window.addEventListener('focusout', intoFloatingMenu, true);
}

/**
 * `sheet`: a bottom sheet on phones, a centred dialog from `sm` up. Callers add only their size (`sm:max-w-*`,
 * `max-h-*`, padding).
 */
const SHEET =
  'top-auto bottom-0 w-full max-w-none translate-y-0 rounded-t-sheet rounded-b-none sm:top-1/2 sm:bottom-auto sm:w-[calc(100%-1.5rem)] sm:-translate-y-1/2 sm:rounded-sheet';

/** `full`: fills the window but a small margin (the code viewer). The caller lays out its own rows. */
const FULL =
  'inset-2 top-2 left-2 h-[calc(100dvh-1rem)] max-h-none w-auto max-w-none translate-x-0 translate-y-0 grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0 sm:p-0';

export function DialogContent({
  className,
  children,
  variant = 'center',
  onPointerDownOutside,
  onInteractOutside,
  onEscapeKeyDown,
  ...props
}: ComponentProps<typeof DialogPrimitive.Content> & { variant?: 'center' | 'sheet' | 'full' }) {
  const { t } = useTranslation();
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-scrim/45 backdrop-blur-[2px] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
      <DialogPrimitive.Content
        className={cn(
          'fixed top-1/2 left-1/2 z-[60] grid max-h-[90vh] w-[calc(100%-1.5rem)] max-w-lg grid-cols-[minmax(0,1fr)] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-sheet border border-hairline bg-popover p-5 shadow-float sm:p-8 dialog-settle data-[state=closed]:animate-out data-[state=closed]:fade-out-0',
          variant === 'sheet' && SHEET,
          variant === 'full' && FULL,
          className,
        )}
        onPointerDownOutside={(e) => {
          if (inFloatingMenu(e)) e.preventDefault();
          onPointerDownOutside?.(e);
        }}
        onInteractOutside={(e) => {
          if (inFloatingMenu(e)) e.preventDefault();
          onInteractOutside?.(e);
        }}
        // Esc inside an open menu (a Dropdown's filter box) closes that menu, not the dialog with the form in it.
        onEscapeKeyDown={(e) => {
          if (inFloatingMenu(e)) e.preventDefault();
          onEscapeKeyDown?.(e);
        }}
        {...props}
      >
        {children}
        <DialogPrimitive.Close className="absolute top-4 right-4 rounded-full p-1 opacity-70 tactile hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <X className="size-4" />
          <span className="sr-only">{t('shell.dialog.close')}</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function DialogHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex flex-col gap-1.5', className)} {...props} />;
}
export function DialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
      {...props}
    />
  );
}
export function DialogTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      className={cn(
        'pr-6 text-2xl leading-none font-semibold tracking-[-0.03em] uppercase wrap-anywhere',
        className,
      )}
      {...props}
    />
  );
}
export function DialogDescription({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      className={cn('text-sm text-muted-foreground wrap-anywhere', className)}
      {...props}
    />
  );
}
