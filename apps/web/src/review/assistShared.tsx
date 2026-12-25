import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { createContext, useContext, useMemo, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { MrChatMessage } from '@relay/shared';

/** Pieces shared by the Code Review assist drawer and Propose changes on MR Detail. */

export const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);

/** The Explain discussion a change starts from. */
export interface ChatContext {
  from: { kind: 'file'; file: string } | { kind: 'branch' };
  conversation: MrChatMessage[];
}

/** Changed files, for turning a `file.dart` mention into a jump. */
export interface FileLinks {
  /** Every changed file, in diff order. */
  files: readonly string[];
  find: (name: string) => string | null;
  jump: (path: string) => void;
}
export const FileLinksContext = createContext<FileLinks | null>(null);

/** The changed files with a lookup by path or (unique) base name; `jump` shows one in the diff. */
export function useFileLinks(files: readonly string[], jump: (path: string) => void): FileLinks {
  // The latest `jump`, so a new closure each render does not rebuild the lookup.
  const jumpRef = useRef(jump);
  jumpRef.current = jump;
  return useMemo<FileLinks>(() => {
    const byKey = new Map<string, string>();
    for (const f of files) {
      byKey.set(f, f);
      const b = baseName(f);
      // An ambiguous base name (two `index.ts`) only links by full path.
      byKey.set(b, byKey.has(b) && byKey.get(b) !== f ? '' : f);
    }
    return {
      files,
      find: (name) => byKey.get(name.replace(/^\.?\//, '')) || null,
      jump: (path) => jumpRef.current(path),
    };
  }, [files]);
}

/** A pane's header: icon, title, the file (a jump) or "All changes on this branch", the AI "?" and close. */
export function PaneHeader({
  icon,
  title,
  file,
  info,
}: {
  icon: ReactNode;
  title: ReactNode;
  file: string | null;
  /** The "?" about the AI feature behind this pane. */
  info?: ReactNode;
}) {
  const { t } = useTranslation();
  const links = useContext(FileLinksContext);
  return (
    <header className="flex items-start gap-3 border-b border-hairline px-4 py-3 sm:px-5">
      <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
        {icon}
      </span>
      <div className="grid min-w-0 flex-1 gap-0.5">
        <DialogPrimitive.Title className="text-sm leading-snug font-semibold text-balance">
          {title}
        </DialogPrimitive.Title>
        {file ? (
          <button
            type="button"
            onClick={() => links?.jump(file)}
            className="min-w-0 justify-self-start truncate font-mono text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            title={t('review.assist.showInDiff', { file })}
          >
            {file}
          </button>
        ) : (
          <DialogPrimitive.Description className="text-xs text-muted-foreground">
            {t('review.assist.wholeBranch')}
          </DialogPrimitive.Description>
        )}
      </div>
      {info}
      <DialogPrimitive.Close
        className="rv-icon-btn -mt-1 -mr-2 shrink-0"
        aria-label={t('review.assist.close')}
      >
        <X className="size-4" aria-hidden />
      </DialogPrimitive.Close>
    </header>
  );
}
