import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/sound/engine', () => ({ playSound: vi.fn() }));

import { playSound } from '@/lib/sound/engine';
import { useBubbleStore } from '@/agentBubble/bubbleStore';
import { useUiStore } from '@/store/ui';
import { applyAppearance, currentAppearance } from './appearance';

describe('appearance by voice', () => {
  beforeEach(() => {
    useUiStore.setState({ theme: 'dark', ascii: 'text', soundOn: false, lightweight: false });
    useBubbleStore.setState({ enabled: true });
    vi.mocked(playSound).mockClear();
  });

  it('reports the settings, the ASCII text ring as off', () => {
    expect(currentAppearance()).toMatchObject({
      theme: 'dark',
      ascii: 'off',
      soundOn: false,
      lightweight: false,
      agentBubble: true,
    });
  });

  it('applies a change through the stores and ignores values not allowed', () => {
    applyAppearance({ theme: 'light', lightweight: true, agentBubble: false });
    expect(useUiStore.getState()).toMatchObject({ theme: 'light', lightweight: true });
    expect(useBubbleStore.getState().enabled).toBe(false);
    applyAppearance({ theme: 'pink' } as never);
    expect(useUiStore.getState().theme).toBe('light');
  });

  it('answers turning sound on with the sound itself', () => {
    applyAppearance({ soundOn: true });
    expect(useUiStore.getState().soundOn).toBe(true);
    expect(playSound).toHaveBeenCalledWith('tick');
  });
});
