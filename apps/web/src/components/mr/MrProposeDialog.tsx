import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useMemo } from 'react';
import { cn } from '@/lib/utils';
import { useMrReview } from '@/lib/reviewApi';
import { FileLinksContext, useFileLinks } from '@/review/assistShared';
import { ProposePane } from '@/review/ProposePane';

/**
 * "Propose changes" on MR Detail: the Code Review pane (these files or the whole branch, AI-written agent prompt),
 * in a side sheet over the MR. Opens on the whole branch. The agent commits and stops; the user pushes from the
 * Cockpit. A file name jumps to the Changes tab.
 */
export function MrProposeDialog({
  repo,
  iid,
  open,
  onClose,
  onShowChanges,
}: {
  repo: string;
  iid: number;
  open: boolean;
  onClose: () => void;
  /** Shows the MR's Changes tab (a file was clicked). */
  onShowChanges: () => void;
}) {
  // Same query as the Changes tab: the changed files, for "These files", `@` and jumps.
  const review = useMrReview(repo, open ? iid : 0);
  const files = useMemo(() => (review.data?.files ?? []).map((f) => f.path), [review.data]);
  const links = useFileLinks(files, () => {
    onClose();
    onShowChanges();
  });
  const source = useMemo(() => ({ kind: 'mr' as const, repoId: repo, iid }), [repo, iid]);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-scrim/45 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // Escape with the @ file list open closes the list, not the sheet.
          onEscapeKeyDown={(e) => {
            const el = document.activeElement;
            const listOpen =
              el?.getAttribute('role') === 'combobox' &&
              el.getAttribute('aria-expanded') === 'true';
            if (listOpen || el?.hasAttribute('data-esc-local')) e.preventDefault();
          }}
          className={cn(
            'fixed inset-y-0 right-0 z-[60] flex w-full flex-col bg-popover outline-none sm:w-[min(36rem,46vw)]',
            'border-l border-hairline shadow-[-12px_0_32px_-16px_rgb(0_0_0/0.18)]',
            'data-[state=open]:animate-in data-[state=open]:slide-in-from-right data-[state=open]:duration-300 data-[state=open]:ease-out',
            'data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=closed]:duration-200',
          )}
        >
          <FileLinksContext.Provider value={links}>
            <ProposePane source={source} initialFiles={[]} chat={undefined} />
          </FileLinksContext.Provider>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
