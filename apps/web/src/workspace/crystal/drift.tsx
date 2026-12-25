import { MathUtils, type Vector3 } from 'three';
import type { PickId } from '../registry';

/**
 * Weightless drift: every crystal wanders slowly about its place on its own smooth path, so the world floats instead
 * of standing still. Each path is a sum of slow sines at unrelated periods (9–31 s), seeded per crystal, so no two move
 * alike and none ever repeats visibly.
 *
 * `liveOffsets` holds, for each crystal, where its tooltip point is now relative to its layout anchor, so the tooltip
 * (`Projector`) can follow a crystal that drifts and turns round the stage.
 */
export const liveOffsets = new Map<PickId, Vector3>();

/** Seeded periods and phases for the three axes. */
export function driftPath(seed: number) {
  const r = (k: number) => {
    const x = Math.sin(seed * 9301.17 + k * 49297.3) * 233280.5;
    return x - Math.floor(x);
  };
  const axis = (k: number) => ({
    f1: (Math.PI * 2) / MathUtils.lerp(9, 17, r(k)),
    f2: (Math.PI * 2) / MathUtils.lerp(19, 31, r(k + 1)),
    p1: r(k + 2) * Math.PI * 2,
    p2: r(k + 3) * Math.PI * 2,
  });
  return { x: axis(1), y: axis(11), z: axis(21) };
}

export type DriftPath = ReturnType<typeof driftPath>;
const wave = (a: DriftPath['x'], t: number) =>
  Math.sin(t * a.f1 + a.p1) * 0.65 + Math.sin(t * a.f2 + a.p2) * 0.35;

/** The drift at time `t`, `radius` metres at most, written into `out`. Flatter in depth and height than across. */
export function driftAt(path: DriftPath, t: number, radius: number, out: Vector3): Vector3 {
  return out.set(
    wave(path.x, t) * radius,
    wave(path.y, t) * radius * 0.55,
    wave(path.z, t) * radius * 0.6,
  );
}
