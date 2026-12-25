import { useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Kbd } from '@/components/ShortcutHelp';
import { Button } from '@/components/ui/button';
import {
  DEFAULT_BINDINGS,
  SHORTCUT_IDS,
  comboFromEvent,
  findConflict,
  formatCombo,
  type ComboConflict,
  type ShortcutId,
} from '@/lib/keybindings';
import { useUiStore } from '@/store/ui';
import { SectionCard } from './SectionCard';

const LABEL_KEY = {
  toggleSidebar: 'settings.shortcuts.toggleSidebar',
  toggleAgentBubble: 'settings.shortcuts.toggleAgentBubble',
  cycleComposerMode: 'settings.shortcuts.cycleComposerMode',
  toggleVoiceMute: 'settings.shortcuts.toggleVoiceMute',
} as const satisfies Record<ShortcutId, string>;
const HINT_KEY = {
  toggleSidebar: 'settings.shortcuts.toggleSidebarHint',
  toggleAgentBubble: 'settings.shortcuts.toggleAgentBubbleHint',
  cycleComposerMode: 'settings.shortcuts.cycleComposerModeHint',
  toggleVoiceMute: 'settings.shortcuts.toggleVoiceMuteHint',
} as const satisfies Record<ShortcutId, string>;

/** One rebindable shortcut: its keys, a key recorder, and a way back to the default. */
function ShortcutRow({ id }: { id: ShortcutId }) {
  const { t } = useTranslation();
  const overrides = useUiStore((s) => s.keybindings);
  const setKeybinding = useUiStore((s) => s.setKeybinding);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const combo = overrides[id] ?? DEFAULT_BINDINGS[id];

  const conflictText = (c: ComboConflict, tried: string) => {
    const shown = formatCombo(tried);
    switch (c.kind) {
      case 'modifier':
        return t('settings.shortcuts.conflictModifier');
      case 'palette':
        return t('settings.shortcuts.conflictPalette', { combo: shown });
      case 'browser':
        return t('settings.shortcuts.conflictBrowser', { combo: shown });
      case 'shortcut':
        return t('settings.shortcuts.conflictShortcut', {
          combo: shown,
          name: t(LABEL_KEY[c.id]),
        });
    }
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!recording) return;
    // Every key goes to the recorder, so neither the global shortcuts nor the browser act on it.
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      setRecording(false);
      setError(null);
      return;
    }
    const next = comboFromEvent(e.nativeEvent);
    if (!next) return;
    const conflict = findConflict(id, next, overrides);
    if (conflict) {
      setError(conflictText(conflict, next));
      return;
    }
    setKeybinding(id, next === DEFAULT_BINDINGS[id] ? null : next);
    setError(null);
    setRecording(false);
  };

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-0.5">
          <span className="text-sm">{t(LABEL_KEY[id])}</span>
          <span className="text-xs text-muted-foreground">{t(HINT_KEY[id])}</span>
        </div>
        <div className="flex items-center gap-2">
          <span aria-label={t('settings.shortcuts.current', { combo: formatCombo(combo) })}>
            <Kbd>{formatCombo(combo)}</Kbd>
          </span>
          <Button
            variant={recording ? 'default' : 'outline'}
            size="sm"
            aria-pressed={recording}
            onClick={() => {
              setRecording((r) => !r);
              setError(null);
            }}
            onKeyDown={onKeyDown}
            onBlur={() => setRecording(false)}
          >
            {recording ? t('settings.shortcuts.recording') : t('settings.shortcuts.change')}
          </Button>
          {overrides[id] ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setKeybinding(id, null);
                setError(null);
              }}
            >
              {t('settings.shortcuts.reset')}
            </Button>
          ) : null}
        </div>
      </div>
      {recording ? (
        <p className="text-xs text-muted-foreground">{t('settings.shortcuts.recordingHint')}</p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Settings > This browser > Keyboard shortcuts. Stored in `core-ui`, so a config export carries it. */
export function ShortcutsCard() {
  const { t } = useTranslation();
  return (
    <SectionCard
      id="shortcuts"
      title="Keyboard shortcuts"
      description={t('settings.descriptions.shortcuts')}
    >
      <div className="grid gap-4">
        {SHORTCUT_IDS.map((id) => (
          <ShortcutRow key={id} id={id} />
        ))}
      </div>
    </SectionCard>
  );
}
