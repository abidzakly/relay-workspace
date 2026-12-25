import { describe, expect, it } from 'vitest';
import { bezelOf, lensPixels } from './lens';
import { mapScale, MAX_MAP_PX } from './useLenses';

const at = (px: Uint8ClampedArray, w: number, x: number, y: number) => {
  const i = (y * w + x) * 4;
  return { r: px[i] ?? 0, g: px[i + 1] ?? 0 };
};

describe('lens map', () => {
  const size = { w: 200, h: 40, r: 20 };
  const px = lensPixels(size);

  it('leaves the flat middle alone', () => {
    expect(at(px, 200, 100, 20)).toEqual({ r: 128, g: 128 });
  });

  it('pulls the page inward at the rim, hardest at the edge', () => {
    const right = at(px, 200, 199, 20);
    const left = at(px, 200, 0, 20);
    const top = at(px, 200, 100, 0);
    expect(right.r).toBeLessThan(128); // samples to the left
    expect(left.r).toBeGreaterThan(128); // samples to the right
    expect(top.g).toBeGreaterThan(128); // samples downward
    expect(128 - at(px, 200, 199, 20).r).toBeGreaterThan(128 - at(px, 200, 192, 20).r);
  });

  it('bends round corners diagonally', () => {
    const corner = at(px, 200, 6, 6);
    expect(corner.r).toBeGreaterThan(128);
    expect(corner.g).toBeGreaterThan(128);
  });

  it('keeps the bezel inside small surfaces', () => {
    const { bezel, shift } = bezelOf({ w: 20, h: 20, r: 10 });
    expect(bezel).toBeLessThanOrEqual(9);
    expect(shift).toBeLessThan(bezel);
  });
});

describe('lens map size', () => {
  it('draws small surfaces at full size and caps big ones', () => {
    expect(mapScale(300, 80)).toBe(1);
    const k = mapScale(1200, 800);
    expect(k).toBeLessThan(1);
    expect(1200 * k * (800 * k)).toBeLessThanOrEqual(MAX_MAP_PX + 1);
  });
});
