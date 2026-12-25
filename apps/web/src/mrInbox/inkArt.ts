export type Pt = [number, number];
/** The box the marks are drawn in (the svg viewBox), in px at full size. */
export const W = 300;
export const H = 160;

/**
 * Red-pen proofreading marks for a card's open threads, kept inside its top-right corner (x 124..300, y 0..96 of the
 * 300 × 160 box) so lane cards can crop to it. One thread: a loop around a spot and a "?". A few: a squiggly underline
 * and an arrow too. Four or more: a second loop, more underlines, a scribbled-out patch and "!".
 */

const f = (n: number) => n.toFixed(1);

/** A smooth curve through points (Catmull-Rom as cubic Béziers). */
export function smooth(pts: Pt[], closed = false): string {
  if (pts.length < 2) return '';
  const p = closed
    ? [pts[pts.length - 1]!, ...pts, pts[0]!, pts[1]!]
    : [pts[0]!, ...pts, pts[pts.length - 1]!];
  let d = `M${f(p[1]![0])} ${f(p[1]![1])}`;
  for (let i = 1; i < p.length - 2; i++) {
    const [a, b, c, e] = [p[i - 1]!, p[i]!, p[i + 1]!, p[i + 2]!];
    const c1: Pt = [b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6];
    const c2: Pt = [c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6];
    d += `C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(c[0])} ${f(c[1])}`;
  }
  return d;
}

export type InkMark = { d: string; width: number };
export type InkGlyph = { text: string; x: number; y: number; size: number; tilt: number };
export type InkArt = { strokes: InkMark[]; glyphs: InkGlyph[] };

/** A hand-drawn loop: an ellipse that wobbles and overshoots where the pen comes back round. */
function loop(r: () => number, c: Pt, rx: number, ry: number): string {
  const start = r() * Math.PI * 2;
  const sweep = Math.PI * 2 + 0.35 + r() * 0.4;
  const n = 18;
  const tilt = (r() - 0.5) * 0.4;
  const pts = Array.from({ length: n + 1 }, (_, i): Pt => {
    const a = start + (sweep * i) / n;
    const k = 1 + (r() - 0.5) * 0.12 + (i / n) * 0.1;
    const x = Math.cos(a) * rx * k;
    const y = Math.sin(a) * ry * k;
    return [
      c[0] + x * Math.cos(tilt) - y * Math.sin(tilt),
      c[1] + x * Math.sin(tilt) + y * Math.cos(tilt),
    ];
  });
  return smooth(pts);
}

/** A squiggly underline. */
function squiggle(r: () => number, from: Pt, len: number): string {
  const n = Math.round(len / 3.5);
  const pts = Array.from({ length: n + 1 }, (_, i): Pt => [
    from[0] + (len * i) / n,
    from[1] + (i % 2 ? -1 : 1) * (1.8 + r() * 1.2) + (i / n) * (r() - 0.5) * 4,
  ]);
  return smooth(pts);
}

/** A curved arrow from `a` to `b`, head included. */
function arrow(r: () => number, a: Pt, b: Pt): string[] {
  const mx = (a[0] + b[0]) / 2;
  const my = (a[1] + b[1]) / 2;
  const bend = 0.25 + r() * 0.2;
  const ctrl: Pt = [mx - (b[1] - a[1]) * bend, my + (b[0] - a[0]) * bend];
  const ang = Math.atan2(b[1] - ctrl[1], b[0] - ctrl[0]);
  const h = 5;
  const head = (s: number): Pt => [b[0] - Math.cos(ang + s) * h, b[1] - Math.sin(ang + s) * h];
  const [l, rr] = [head(0.5), head(-0.5)];
  return [
    `M${f(a[0])} ${f(a[1])}Q${f(ctrl[0])} ${f(ctrl[1])} ${f(b[0])} ${f(b[1])}`,
    `M${f(l[0])} ${f(l[1])}L${f(b[0])} ${f(b[1])}L${f(rr[0])} ${f(rr[1])}`,
  ];
}

/** A patch scribbled out: quick back-and-forth strokes. */
function scribble(r: () => number, c: Pt, w: number, h: number): string {
  const n = 15;
  const pts = Array.from({ length: n }, (_, i): Pt => [
    c[0] - w / 2 + (w * i) / (n - 1) + (r() - 0.5) * 2,
    c[1] + (i % 2 ? -h / 2 : h / 2) + (r() - 0.5) * 2,
  ]);
  return smooth(pts);
}

export function inkArt(level: 0 | 1 | 2 | 3, r: () => number): InkArt {
  const out: InkArt = { strokes: [], glyphs: [] };
  if (!level) return out;
  const c: Pt = [238 + r() * 22, 26 + r() * 10];
  out.strokes.push({ d: loop(r, c, 30 + r() * 6, 12 + r() * 4), width: 1.7 });
  out.glyphs.push({ text: '?', x: 286 - r() * 6, y: 70 + r() * 10, size: 26, tilt: 8 + r() * 10 });
  if (level >= 2) {
    const u: Pt = [160 + r() * 14, 66 + r() * 8];
    const len = 70 + r() * 20;
    out.strokes.push({ d: squiggle(r, u, len), width: 1.4 });
    out.strokes.push(
      ...arrow(r, [u[0] + len * 0.85, u[1] - 6], [c[0] - 6, c[1] + 14]).map((d) => ({
        d,
        width: 1.3,
      })),
    );
  }
  if (level >= 3) {
    out.strokes.push({ d: loop(r, [174 + r() * 10, 30 + r() * 6], 16, 9), width: 1.5 });
    out.strokes.push({ d: squiggle(r, [150 + r() * 10, 86 + r() * 4], 60 + r() * 20), width: 1.3 });
    out.strokes.push({ d: scribble(r, [214 + r() * 10, 50 + r() * 6], 22, 9), width: 1.2 });
    out.glyphs.push({ text: '!', x: 268, y: 92, size: 22, tilt: -6 - r() * 8 });
  }
  return out;
}
