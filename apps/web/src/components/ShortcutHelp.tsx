import { useTranslation } from 'react-i18next';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useEnabledNav } from '@/lib/features';
import { formatCombo, useBinding } from '@/lib/keybindings';
import { PALETTE_KEY_LABEL, IS_MAC } from '@/lib/shortcuts';
import { usePaletteStore } from '@/store/palette';
import { useUiStore } from '@/store/ui';

/** `label` is a `shell.shortcuts` key. */
const GENERAL: { keys: string[]; label: 'palette' | 'help' | 'refresh' | 'theme' }[] = [
  { keys: IS_MAC ? [PALETTE_KEY_LABEL, 'Ctrl+K'] : [PALETTE_KEY_LABEL], label: 'palette' },
  { keys: ['?'], label: 'help' },
  { keys: ['r'], label: 'refresh' },
  { keys: ['t'], label: 'theme' },
];

/** Keys of the Code Reviewer session (`review/ReviewWorkspace.tsx`). */
const REVIEW: { keys: string[]; label: string }[] = [
  { keys: ['j', 'k'], label: 'Next / previous file' },
  { keys: ['n', 'p'], label: 'Next / previous change' },
  { keys: [']', '['], label: 'Next / previous open comment' },
  { keys: ['s'], label: 'Inline or split view' },
  { keys: ['e'], label: 'Fold the current file' },
  { keys: ['v'], label: 'Mark the current file viewed' },
];

/** Keys of the Living Workspace (`workspace/WorkspaceShell.tsx`, `WorkspaceCanvas.tsx`, `StageSearch.tsx`). */
const WORKSPACE: {
  keys: string[];
  label: 'turnStage' | 'openCentre' | 'search' | 'zoom' | 'resetView' | 'closePage' | 'fullScreen';
}[] = [
  { keys: ['←', '→'], label: 'turnStage' },
  { keys: ['Enter'], label: 'openCentre' },
  { keys: ['a–z'], label: 'search' },
  { keys: ['+', '-'], label: 'zoom' },
  { keys: ['0'], label: 'resetView' },
  { keys: ['Esc'], label: 'closePage' },
  { keys: ['Shift+F'], label: 'fullScreen' },
];

export function Kbd({ children }: { children: string }) {
  return (
    <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
      {children}
    </kbd>
  );
}

function Row({ keys, label }: { keys: string[]; label: string }) {
  return (
    <li className="flex items-center justify-between gap-4 text-sm">
      <span>{label}</span>
      <span className="flex shrink-0 gap-1">
        {keys.map((key) => (
          <Kbd key={key}>{key}</Kbd>
        ))}
      </span>
    </li>
  );
}

/** Lists the keys of `lib/shortcuts.ts`. */
export function ShortcutHelp() {
  const open = usePaletteStore((s) => s.helpOpen);
  const setOpen = usePaletteStore((s) => s.setHelpOpen);
  const scene = useUiStore((s) => s.homeMode) === 'scene';
  const nav = useEnabledNav();
  const sidebarCombo = formatCombo(useBinding('toggleSidebar'));
  const bubbleCombo = formatCombo(useBinding('toggleAgentBubble'));
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent aria-describedby={undefined} className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('shell.shortcuts.title')}</DialogTitle>
        </DialogHeader>
        <ul className="grid gap-2">
          {GENERAL.map((row) => (
            <Row key={row.label} keys={row.keys} label={t(`shell.shortcuts.${row.label}`)} />
          ))}
          {scene ? null : <Row keys={[sidebarCombo]} label={t('shell.shortcuts.toggleSidebar')} />}
          <Row keys={[bubbleCombo]} label={t('shell.shortcuts.toggleAgentBubble')} />
        </ul>
        <section className="grid gap-2">
          <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Go to
          </h3>
          <ul className="grid gap-2">
            {nav
              .filter((item) => scene || !item.sceneOnly)
              .map((item) => (
                <Row key={item.to} keys={[`g ${item.chord}`]} label={item.label} />
              ))}
          </ul>
        </section>
        {scene && (
          <section className="grid gap-2">
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {t('shell.shortcuts.workspaceTitle')}
            </h3>
            <ul className="grid gap-2">
              {WORKSPACE.map((row) => (
                <Row key={row.label} keys={row.keys} label={t(`shell.shortcuts.${row.label}`)} />
              ))}
            </ul>
          </section>
        )}
        <section className="grid gap-2">
          <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            In a code review
          </h3>
          <ul className="grid gap-2">
            {REVIEW.map((row) => (
              <Row key={row.label} {...row} />
            ))}
          </ul>
        </section>
        <p className="text-xs text-muted-foreground">
          Shortcuts stay quiet while you type in a field or the terminal panel, and while a dialog
          is open. In the palette, use the arrow keys and Enter. Writes to Notion or GitLab always
          stop at their confirm dialog or form.
        </p>
      </DialogContent>
    </Dialog>
  );
}
