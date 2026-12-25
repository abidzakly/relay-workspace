import { IS_MAC } from './shortcuts';
import { useUiStore } from '@/store/ui';

/**
 * Shortcuts the user can rebind (Settings > This browser > Keyboard shortcuts). A combo is a string such as
 * `Mod+Shift+S`: `Mod` is ⌘ on macOS and Ctrl elsewhere, so one stored value means the natural key on each OS and
 * survives a backup restored on another machine. The store keeps only overrides; a missing id uses its default.
 */
export type ShortcutId =
  'toggleSidebar' | 'toggleAgentBubble' | 'cycleComposerMode' | 'toggleVoiceMute';

export const SHORTCUT_IDS: ShortcutId[] = [
  'toggleSidebar',
  'toggleAgentBubble',
  'cycleComposerMode',
  'toggleVoiceMute',
];

export const DEFAULT_BINDINGS: Record<ShortcutId, string> = {
  toggleSidebar: 'Mod+S',
  toggleAgentBubble: 'Alt+A',
  // Only in the Cockpit composer, where Tab has no other job outside lists and code.
  cycleComposerMode: 'Shift+Tab',
  toggleVoiceMute: 'Alt+M',
};

/** Shortcuts that act only inside the message box: a plain Shift+Tab is fine there (it never leaves the box). */
const FIELD_ONLY: ReadonlySet<ShortcutId> = new Set(['cycleComposerMode']);

const MODIFIER_KEYS = new Set(['Meta', 'Control', 'Alt', 'Shift', 'AltGraph', 'CapsLock', 'Fn']);

/** The key part of a combo. Letters and digits come from the physical key, so ⌥S on a Mac is `S`, not `ß`. */
function keyName(e: KeyboardEvent): string {
  const letter = /^Key([A-Z])$/.exec(e.code);
  if (letter) return letter[1]!;
  const digit = /^Digit(\d)$/.exec(e.code);
  if (digit) return digit[1]!;
  if (e.key === ' ') return 'Space';
  return e.key.length === 1 ? e.key.toUpperCase() : e.key;
}

/** The combo a key press makes, or null while only modifiers are held. */
export function comboFromEvent(e: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  const parts: string[] = [];
  if (IS_MAC ? e.metaKey : e.ctrlKey) parts.push('Mod');
  if (IS_MAC && e.ctrlKey) parts.push('Ctrl');
  if (!IS_MAC && e.metaKey) parts.push('Meta');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(keyName(e));
  return parts.join('+');
}

export function matchesCombo(e: KeyboardEvent, combo: string): boolean {
  return comboFromEvent(e) === combo;
}

const MAC_SYMBOL: Record<string, string> = { Mod: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' };
const OTHER_LABEL: Record<string, string> = {
  Mod: 'Ctrl',
  Meta: 'Win',
  Alt: 'Alt',
  Shift: 'Shift',
};

/** How a combo reads on this OS: `⌘S` on macOS, `Ctrl+S` elsewhere. */
export function formatCombo(combo: string): string {
  const parts = combo.split('+');
  if (IS_MAC) return parts.map((p) => MAC_SYMBOL[p] ?? p).join('');
  return parts.map((p) => OTHER_LABEL[p] ?? p).join('+');
}

export function bindingOf(id: ShortcutId, overrides: Record<string, string>): string {
  return overrides[id] ?? DEFAULT_BINDINGS[id];
}

/** The active combo for a shortcut, live. */
export function useBinding(id: ShortcutId): string {
  return useUiStore((s) => bindingOf(id, s.keybindings));
}

/** Read outside React (the global key listener). */
export function bindingNow(id: ShortcutId): string {
  return bindingOf(id, useUiStore.getState().keybindings);
}

export type ComboConflict =
  | { kind: 'modifier' }
  | { kind: 'palette' }
  | { kind: 'browser' }
  | { kind: 'shortcut'; id: ShortcutId };

/** Keys the browser or text editing needs. A rebindable shortcut fires inside fields too, so these stay free. */
const RESERVED = new Set(
  ['A', 'C', 'V', 'X', 'Z', 'Y', 'F', 'P', 'W', 'T', 'N', 'Q', 'R', 'L', 'Tab'].flatMap((k) => [
    `Mod+${k}`,
    `Mod+Shift+${k}`,
  ]),
);

/**
 * Why a combo cannot be used for `id`, or null when it is free. Plain keys are refused: they belong to the
 * single-key shortcuts (`?`, `r`, `t`, `g`) and to typing.
 */
export function findConflict(
  id: ShortcutId,
  combo: string,
  overrides: Record<string, string>,
): ComboConflict | null {
  const parts = combo.split('+');
  const fieldTab = FIELD_ONLY.has(id) && combo === 'Shift+Tab';
  if (!fieldTab && !parts.some((p) => p === 'Mod' || p === 'Ctrl' || p === 'Meta' || p === 'Alt')) {
    return { kind: 'modifier' };
  }
  if (combo === 'Mod+K' || (IS_MAC && combo === 'Ctrl+K')) return { kind: 'palette' };
  if (RESERVED.has(combo)) return { kind: 'browser' };
  const other = SHORTCUT_IDS.find((o) => o !== id && bindingOf(o, overrides) === combo);
  return other ? { kind: 'shortcut', id: other } : null;
}
