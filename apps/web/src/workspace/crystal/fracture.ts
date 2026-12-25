import { BufferAttribute, BufferGeometry, Vector3 } from 'three';

/** One broken-off piece: its geometry is centred on `centre`, so it spins about its own middle. */
export interface Shard {
  geometry: BufferGeometry;
  /** Where the piece's middle sits in the whole rock (rock units). */
  centre: Vector3;
  /** Which way it flies when the rock breaks: out from the core, a little randomised, the front ones at the viewer. */
  dir: Vector3;
  /** Launch speed, rock units a second: small chips fly fastest. */
  speed: number;
  /** Tumble axis and how far it turns in flight (radians). */
  axis: Vector3;
  spin: number;
  /** Its share of the rock's volume, 0 … 1. */
  size: number;
}

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** A corner of a triangle: position, normal, uv. */
interface Vert {
  p: Vector3;
  n: Vector3;
  u: number;
  v: number;
}
/** A triangle; `cap` marks a fresh fracture face (drawn frosted). */
interface Tri {
  a: Vert;
  b: Vert;
  c: Vert;
  cap: boolean;
}

const lerpVert = (x: Vert, y: Vert, t: number): Vert => ({
  p: x.p.clone().lerp(y.p, t),
  n: x.n.clone().lerp(y.n, t).normalize(),
  u: x.u + (y.u - x.u) * t,
  v: x.v + (y.v - x.v) * t,
});

/**
 * Keeps the part of a closed mesh behind the plane (dot(p − o, n) ≤ 0) and closes the cut with a flat cap facing +n,
 * so the piece stays solid. The cap is the convex hull of the cut points: the rocks are near-convex pebbles.
 */
function clip(tris: Tri[], o: Vector3, n: Vector3): Tri[] {
  const out: Tri[] = [];
  const cut: Vector3[] = [];
  const dist = (v: Vert) => (v.p.x - o.x) * n.x + (v.p.y - o.y) * n.y + (v.p.z - o.z) * n.z;
  for (const t of tris) {
    // Hot path, no allocation: most triangles lie wholly on one side.
    const d0 = dist(t.a);
    const d1 = dist(t.b);
    const d2 = dist(t.c);
    if (d0 <= 0 && d1 <= 0 && d2 <= 0) {
      out.push(t);
      continue;
    }
    if (d0 > 0 && d1 > 0 && d2 > 0) continue;
    const vs = [t.a, t.b, t.c];
    const ds = [d0, d1, d2];
    // Walk the triangle's edges, keeping the inside corners and the crossings (Sutherland–Hodgman on one triangle).
    const poly: Vert[] = [];
    for (let i = 0; i < 3; i++) {
      const x = vs[i]!;
      const y = vs[(i + 1) % 3]!;
      const dx = ds[i]!;
      const dy = ds[(i + 1) % 3]!;
      if (dx <= 0) poly.push(x);
      if (dx <= 0 !== dy <= 0) {
        const m = lerpVert(x, y, dx / (dx - dy));
        poly.push(m);
        cut.push(m.p);
      }
    }
    for (let i = 1; i + 1 < poly.length; i++) {
      out.push({ a: poly[0]!, b: poly[i]!, c: poly[i + 1]!, cap: t.cap });
    }
  }
  if (cut.length < 3) return out;

  // The cap: hull of the cut points in the plane's own 2D basis, fanned from its first corner.
  const e1 = Math.abs(n.x) < 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
  e1.sub(n.clone().multiplyScalar(e1.dot(n))).normalize();
  const e2 = new Vector3().crossVectors(n, e1);
  const pts = cut.map((p) => {
    const d = p.clone().sub(o);
    return { p, x: d.dot(e1), y: d.dot(e2) };
  });
  pts.sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o2: (typeof pts)[0], a: (typeof pts)[0], b: (typeof pts)[0]) =>
    (a.x - o2.x) * (b.y - o2.y) - (a.y - o2.y) * (b.x - o2.x);
  const lower: typeof pts = [];
  for (const p of pts) {
    while (
      lower.length >= 2 &&
      cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 1e-9
    )
      lower.pop();
    lower.push(p);
  }
  const upper: typeof pts = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]!;
    while (
      upper.length >= 2 &&
      cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 1e-9
    )
      upper.pop();
    upper.push(p);
  }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  if (hull.length < 3) return out;
  // Counter-clockwise in (e1, e2) faces +n (e1 × e2 = n): the cap looks out of the piece.
  const corner = (h: (typeof pts)[0]): Vert => ({
    p: h.p.clone(),
    n: n.clone(),
    u: h.x * 0.9 + 0.5,
    v: h.y * 0.9 + 0.5,
  });
  const c0 = corner(hull[0]!);
  for (let i = 1; i + 1 < hull.length; i++) {
    out.push({ a: c0, b: corner(hull[i]!), c: corner(hull[i + 1]!), cap: true });
  }
  return out;
}

/**
 * Breaks a closed rock into solid pieces, like a dropped ice cube: Voronoi cells around `count` seeds, each the rock
 * clipped by the planes halfway to its neighbours, every cut closed by a flat fracture face. Most seeds crowd the
 * front (where it is struck), so the front splinters into chips while the back breaks into big slabs.
 * Group 0 is the outer surface, group 1 the fracture faces, so the inside can be drawn frosted.
 */
export function fracture(src: BufferGeometry, count: number, seed: number): Shard[] {
  const r = rng(seed);
  const pos = src.getAttribute('position');
  const nrm = src.getAttribute('normal');
  const uv = src.getAttribute('uv');
  const index = src.getIndex();
  src.computeBoundingBox();
  const box = src.boundingBox!;
  const size = box.getSize(new Vector3());
  const mid = box.getCenter(new Vector3());

  const vert = (i: number): Vert => ({
    p: new Vector3().fromBufferAttribute(pos, i),
    n: new Vector3().fromBufferAttribute(nrm, i),
    u: uv ? uv.getX(i) : 0,
    v: uv ? uv.getY(i) : 0,
  });
  const whole: Tri[] = [];
  const triCount = index ? index.count : pos.count;
  for (let t = 0; t < triCount; t += 3) {
    const id = (k: number) => (index ? index.getX(t + k) : t + k);
    whole.push({ a: vert(id(0)), b: vert(id(1)), c: vert(id(2)), cap: false });
  }

  // Seeds: a cluster at the struck front, the rest spread through the rock.
  const seeds: Vector3[] = [];
  const front = Math.round(count * 0.6);
  for (let i = 0; i < count; i++) {
    const s =
      i < front
        ? new Vector3(
            (r() - 0.5) * size.x * 0.55,
            (r() - 0.5) * size.y * 0.6,
            size.z * (0.12 + r() * 0.3),
          )
        : new Vector3(
            (r() - 0.5) * size.x * 0.9,
            (r() - 0.5) * size.y * 0.9,
            (r() - 0.7) * size.z * 0.9,
          );
    seeds.push(s.add(mid));
  }

  const totalVolume = Math.abs(volumeOf(whole)) || 1;
  const shards: Shard[] = [];
  const o = new Vector3();
  const n = new Vector3();
  for (let i = 0; i < seeds.length; i++) {
    const si = seeds[i]!;
    // Nearest neighbours first: the piece shrinks fast, so later cuts touch fewer triangles.
    const others = seeds
      .filter((_, j) => j !== i)
      .sort((a, b) => a.distanceToSquared(si) - b.distanceToSquared(si));
    let piece = whole;
    let reach = reachOf(piece, si);
    for (const sj of others) {
      // The cut lies halfway to the neighbour; once that is beyond the piece's farthest corner, no later (farther)
      // neighbour can cut it either.
      if (sj.distanceTo(si) / 2 > reach) break;
      n.copy(sj).sub(si).normalize();
      o.copy(si).add(sj).multiplyScalar(0.5);
      piece = clip(piece, o, n);
      if (piece.length === 0) break;
      reach = reachOf(piece, si);
    }
    if (piece.length < 4) continue;
    const volume = Math.abs(volumeOf(piece));
    if (volume / totalVolume < 0.002) continue;
    shards.push(toShard(piece, volume / totalVolume, mid, r));
  }
  return shards;
}

/** How far the piece's farthest corner is from `p`. */
function reachOf(tris: Tri[], p: Vector3): number {
  let r = 0;
  for (const t of tris) {
    r = Math.max(
      r,
      t.a.p.distanceToSquared(p),
      t.b.p.distanceToSquared(p),
      t.c.p.distanceToSquared(p),
    );
  }
  return Math.sqrt(r);
}

/** Signed volume of a closed triangle mesh (divergence theorem). */
function volumeOf(tris: Tri[]): number {
  let v = 0;
  for (const t of tris) v += t.a.p.dot(new Vector3().crossVectors(t.b.p, t.c.p));
  return v / 6;
}

function toShard(tris: Tri[], size: number, mid: Vector3, r: () => number): Shard {
  // Area-weighted middle of the piece's surface: close enough to its centre of mass to spin about.
  const centre = new Vector3();
  let area = 0;
  const e1 = new Vector3();
  const e2 = new Vector3();
  for (const t of tris) {
    const a = e1.copy(t.b.p).sub(t.a.p).cross(e2.copy(t.c.p).sub(t.a.p)).length() / 2;
    centre.addScaledVector(t.a.p.clone().add(t.b.p).add(t.c.p), a / 3);
    area += a;
  }
  centre.divideScalar(area || 1);

  // Outer surface first (group 0), fracture faces after (group 1).
  const ordered = [...tris.filter((t) => !t.cap), ...tris.filter((t) => t.cap)];
  const surface = ordered.findIndex((t) => t.cap);
  const surfaceTris = surface < 0 ? ordered.length : surface;
  const position = new Float32Array(ordered.length * 9);
  const normal = new Float32Array(ordered.length * 9);
  const uvs = new Float32Array(ordered.length * 6);
  ordered.forEach((t, i) => {
    [t.a, t.b, t.c].forEach((v, k) => {
      const j = i * 3 + k;
      position.set([v.p.x - centre.x, v.p.y - centre.y, v.p.z - centre.z], j * 3);
      normal.set([v.n.x, v.n.y, v.n.z], j * 3);
      uvs.set([v.u, v.v], j * 2);
    });
  });
  smoothNormals(position, normal);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(position, 3));
  g.setAttribute('normal', new BufferAttribute(normal, 3));
  g.setAttribute('uv', new BufferAttribute(uvs, 2));
  g.addGroup(0, surfaceTris * 3, 0);
  g.addGroup(surfaceTris * 3, (ordered.length - surfaceTris) * 3, 1);
  g.computeBoundingSphere();

  // Out from the middle, jittered; the front pieces lean at the viewer (+z), so a few fly past the camera.
  const out = centre.clone().sub(mid);
  const dir = out
    .normalize()
    .add(new Vector3(r() - 0.5, r() - 0.35, r() - 0.5).multiplyScalar(0.7));
  if (centre.z > mid.z) dir.z += 0.6 + r() * 0.8;
  dir.normalize();
  // Small chips fly fast and spin hard; big slabs lumber.
  const small = 1 - Math.min(1, Math.cbrt(size) / Math.cbrt(0.25));
  return {
    geometry: g,
    centre,
    dir,
    speed: 3.5 + small * 5 + r() * 1.5,
    axis: new Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(),
    spin: (1.5 + small * 4 + r() * 2) * (r() < 0.5 ? -1 : 1),
    size,
  };
}

/**
 * Rounds a piece's shading: every corner takes the average normal of all faces meeting at its position, so the flat
 * break faces roll into the skin like a pebble of ice instead of reading as cut cardboard. The geometry stays sharp.
 */
function smoothNormals(position: Float32Array, normal: Float32Array) {
  const key = (i: number) =>
    `${Math.round(position[i]! * 1e4)},${Math.round(position[i + 1]! * 1e4)},${Math.round(position[i + 2]! * 1e4)}`;
  const sum = new Map<string, Vector3>();
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  for (let t = 0; t < position.length; t += 9) {
    a.fromArray(position, t);
    b.fromArray(position, t + 3);
    c.fromArray(position, t + 6);
    // Face normal weighted by area.
    const fn = b.clone().sub(a).cross(c.clone().sub(a));
    for (let k = 0; k < 3; k++) {
      const id = key(t + k * 3);
      const acc = sum.get(id);
      if (acc) acc.add(fn);
      else sum.set(id, fn.clone());
    }
  }
  for (let i = 0; i < position.length; i += 3) {
    const nrm = sum.get(key(i))!.clone().normalize();
    // Keep a little of the original, so the outer skin keeps its own detail.
    a.fromArray(normal, i).lerp(nrm, 0.75).normalize();
    a.toArray(normal, i);
  }
}

const cache = new Map<string, Shard[]>();

/** The pieces of one rock shape, cut once and shared by every crystal that uses it. */
export function shardsOf(key: string, src: BufferGeometry, count = 22): Shard[] {
  let s = cache.get(key);
  if (!s) {
    s = fracture(src, count, key.length * 7919 + key.charCodeAt(key.length - 1));
    cache.set(key, s);
  }
  return s;
}

/** The pieces if they are cut already, else null. */
export const cachedShards = (key: string): Shard[] | null => cache.get(key) ?? null;

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
};

/**
 * Cuts the pieces when the page is idle (about 20 ms a rock shape), so loading the world never stutters. Returns a
 * cancel function.
 */
export function cutWhenIdle(key: string, src: BufferGeometry, done: (s: Shard[]) => void) {
  const w = window as IdleWindow;
  const run = () => done(shardsOf(key, src));
  if (w.requestIdleCallback) {
    const id = w.requestIdleCallback(run, { timeout: 3000 });
    return () => w.cancelIdleCallback?.(id);
  }
  const id = window.setTimeout(run, 300 + Math.random() * 600);
  return () => window.clearTimeout(id);
}
