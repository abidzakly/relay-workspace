/**
 * The Liquid Glass lens. Each `.glass` surface is treated as a slab of glass whose rim curves down like a
 * rounded bezel. Light passing through the curved rim bends (Snell's law), so the page behind it shows displaced
 * toward the edge: magnified and stretched, flat and true in the middle. The map is drawn for the surface's real
 * size and corner radius, so a pill, a card and a round grip each get their own lens.
 */

/** Refractive index of the glass (crown glass ≈ 1.5). */
const IOR = 1.5;

export interface LensSize {
  w: number;
  h: number;
  /** Corner radius in px, already clamped to half the short side. */
  r: number;
}

/** How wide the curved rim is, and the largest shift (px) it causes at the very edge. */
export function bezelOf({ w, h, r }: LensSize): { bezel: number; shift: number } {
  const bezel = Math.max(4, Math.min(r * 0.95, Math.min(w, h) / 2 - 1, 22));
  return { bezel, shift: Math.min(bezel * 0.9, 18) };
}

/**
 * The rim's height profile: a squircle, steep at the edge and flat where it meets the face. `t` is 0 at the edge and
 * 1 at the inner end of the bezel. Its slope gives the surface normal.
 */
const height = (t: number) => Math.pow(1 - Math.pow(1 - t, 4), 1 / 4);

/** Lateral shift for the bezel at `t`, 0 to 1: how far a vertical ray is bent by the tilted surface there. */
function bend(t: number): number {
  const dt = 1e-3;
  const a = Math.min(t, 1 - dt);
  const slope = (height(a + dt) - height(a)) / dt;
  const tilt = Math.atan(slope); // the surface normal's angle from vertical
  const out = Math.asin(Math.sin(tilt) / IOR);
  return Math.tan(tilt - out);
}

/** The profile, sampled once and normalised so the edge (strongest bend) is 1. */
const PROFILE = (() => {
  const n = 256;
  const raw = Array.from({ length: n + 1 }, (_, i) => bend(i / n));
  const max = Math.max(...raw);
  return raw.map((v) => v / max);
})();

const profileAt = (t: number): number =>
  PROFILE[Math.round(Math.max(0, Math.min(1, t)) * (PROFILE.length - 1))] ?? 0;

/**
 * The displacement map, as RGBA pixels: red is the horizontal shift, green the vertical, 128 is none. Each rim pixel
 * samples the page further in, along the normal, so the backdrop stretches out toward the edge (and never samples
 * outside the surface, where Chromium has nothing to show).
 */
export function lensPixels(
  size: LensSize,
  bezel = bezelOf(size).bezel,
): Uint8ClampedArray<ArrayBuffer> {
  const { w, h, r } = size;
  const px = new Uint8ClampedArray(new ArrayBuffer(w * h * 4));
  const hx = w / 2;
  const hy = h / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Signed distance to the rounded rectangle, and the outward normal.
      const pxc = x + 0.5 - hx;
      const pyc = y + 0.5 - hy;
      const qx = Math.abs(pxc) - (hx - r);
      const qy = Math.abs(pyc) - (hy - r);
      let dist: number;
      let nx = 0;
      let ny = 0;
      if (qx > 0 && qy > 0) {
        const len = Math.hypot(qx, qy);
        dist = len - r;
        nx = (qx / len) * Math.sign(pxc);
        ny = (qy / len) * Math.sign(pyc);
      } else if (qx > qy) {
        dist = qx - r;
        nx = Math.sign(pxc);
      } else {
        dist = qy - r;
        ny = Math.sign(pyc);
      }
      const inside = -dist;
      const i = (y * w + x) * 4;
      let m = 0;
      if (inside >= 0 && inside < bezel) m = profileAt(inside / bezel);
      // Sample inward: shift against the outward normal.
      px[i] = 128 - Math.round(nx * m * 127);
      px[i + 1] = 128 - Math.round(ny * m * 127);
      px[i + 2] = 128;
      px[i + 3] = 255;
    }
  }
  return px;
}
