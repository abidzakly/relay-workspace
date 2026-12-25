import { describe, expect, it } from 'vitest';
import { DEFAULT_SLOT, effectiveSlot, moveSlot, nearestSlot, nearestSlotTo } from './islandSlots';
import { migrateToastPrefs, useToastPrefs } from './prefs';

describe('island slots', () => {
  it('snaps a drop to the region it lands in: thirds across, halves down', () => {
    expect(nearestSlot(50, 50, 1200, 800)).toBe('top-left');
    expect(nearestSlot(600, 390, 1200, 800)).toBe('top-center');
    expect(nearestSlot(1150, 30, 1200, 800)).toBe('top-right');
    expect(nearestSlot(10, 790, 1200, 800)).toBe('bottom-left');
    expect(nearestSlot(600, 700, 1200, 800)).toBe('bottom-center');
    expect(nearestSlot(1199, 799, 1200, 800)).toBe('bottom-right');
  });

  it('steps between slots with the arrow keys, clamped at the edges, and Home resets', () => {
    expect(moveSlot('top-center', 'ArrowDown')).toBe('bottom-center');
    expect(moveSlot('bottom-left', 'ArrowUp')).toBe('top-left');
    expect(moveSlot('top-center', 'ArrowLeft')).toBe('top-left');
    expect(moveSlot('top-left', 'ArrowLeft')).toBe('top-left');
    expect(moveSlot('bottom-center', 'ArrowRight')).toBe('bottom-right');
    expect(moveSlot('bottom-right', 'ArrowRight')).toBe('bottom-right');
    expect(moveSlot('bottom-right', 'Home')).toBe(DEFAULT_SLOT);
    expect(moveSlot('top-left', 'Enter')).toBeNull();
  });

  it('keeps only the row on a phone', () => {
    expect(effectiveSlot('bottom-left', true)).toBe('bottom-center');
    expect(effectiveSlot('top-right', true)).toBe('top-center');
    expect(effectiveSlot('top-right', false)).toBe('top-right');
  });

  it('snaps to the slot whose resting centre is nearest the island, lifts included', () => {
    const centers = {
      'top-left': { x: 110, y: 31 },
      'top-center': { x: 600, y: 31 },
      'top-right': { x: 1090, y: 31 },
      'bottom-left': { x: 110, y: 769 },
      'bottom-center': { x: 600, y: 560 },
      'bottom-right': { x: 1090, y: 690 },
    };
    expect(nearestSlotTo({ x: 590, y: 520 }, centers)).toBe('bottom-center');
    expect(nearestSlotTo({ x: 1000, y: 600 }, centers)).toBe('bottom-right');
    expect(nearestSlotTo({ x: 300, y: 200 }, centers)).toBe('top-left');
    expect(nearestSlotTo({ x: 380, y: 200 }, centers)).toBe('top-center');
    expect(nearestSlotTo({ x: 0, y: 0 }, {})).toBeNull();
  });

  it('starts new browsers on the Glass stack', () => {
    expect(useToastPrefs.getInitialState().layout).toBe('stack');
  });

  it('keeps the layout and Expressive, and drops the retired glass and drop indicator choices', () => {
    expect(migrateToastPrefs({ layout: 'pill', expressive: true }, 1)).toEqual({
      layout: 'pill',
      expressive: true,
    });
    expect(
      migrateToastPrefs({ layout: 'island', glass: 'frosted', dropIndicator: 'ghost' }, 3),
    ).toEqual({ layout: 'island' });
  });
});
