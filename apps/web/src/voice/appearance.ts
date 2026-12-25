import { parseAppearance, type Appearance, type AppearancePatch } from '@relay/shared';
import { useBubbleStore } from '@/agentBubble/bubbleStore';
import { playSound } from '@/lib/sound/engine';
import { useUiStore } from '@/store/ui';

/** This browser's Appearance settings, as Jarvis sees them (`[appearance: …]` with each ask). */
export function currentAppearance(): Appearance {
  const s = useUiStore.getState();
  return {
    theme: s.theme,
    homeMode: s.homeMode,
    mode3d: s.mode3d,
    scope: s.scope,
    // The ASCII text ring alone counts as off, as in Settings.
    ascii: s.ascii === 'full' ? 'full' : 'off',
    asciiTone: s.asciiTone,
    fpsCap: s.fpsCap,
    lightweight: s.lightweight,
    soundOn: s.soundOn,
    hapticsOn: s.hapticsOn,
    agentBubble: useBubbleStore.getState().enabled,
  };
}

/** Applies what Jarvis changed (`ui_appearance`) through the same setters as Settings; unknown values are ignored. */
export function applyAppearance(input: AppearancePatch): void {
  const { patch: p } = parseAppearance(input);
  const s = useUiStore.getState();
  if (p.theme !== undefined) s.setTheme(p.theme);
  if (p.homeMode !== undefined) s.setHomeMode(p.homeMode);
  if (p.mode3d !== undefined) s.setMode3d(p.mode3d);
  if (p.scope !== undefined) s.setScope(p.scope);
  if (p.ascii !== undefined) s.setAscii(p.ascii);
  if (p.asciiTone !== undefined) s.setAsciiTone(p.asciiTone);
  if (p.fpsCap !== undefined) s.setFpsCap(p.fpsCap);
  if (p.lightweight !== undefined) s.setLightweight(p.lightweight);
  if (p.soundOn !== undefined) {
    s.setSoundOn(p.soundOn);
    // As in Settings: turning sound on answers with the sound itself.
    if (p.soundOn) playSound('tick');
  }
  if (p.hapticsOn !== undefined) s.setHapticsOn(p.hapticsOn);
  if (p.agentBubble !== undefined) useBubbleStore.getState().setEnabled(p.agentBubble);
}
