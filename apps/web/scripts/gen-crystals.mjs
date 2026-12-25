/**
 * Generates the Paper & Ink 3D assets: our own crystal rocks, the emblems held inside them and the pixel-art
 * crystal sprite. Everything is computed here from seeded noise and hand-written
 * shapes; nothing is downloaded. Deterministic: the same seeds give the same files.
 *
 *   node apps/web/scripts/gen-crystals.mjs
 *
 * Writes apps/web/public/models/*.glb (meshopt-compressed) and apps/web/public/textures/pixel-crystal.png.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import {
  BufferAttribute,
  CatmullRomCurve3,
  Color,
  Group,
  IcosahedronGeometry,
  LineCurve3,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Scene,
  SphereGeometry,
  TubeGeometry,
  Vector3,
} from 'three';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { quantize, reorder } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const MODELS = join(ROOT, 'models');
const TEXTURES = join(ROOT, 'textures');
mkdirSync(MODELS, { recursive: true });
mkdirSync(TEXTURES, { recursive: true });

// GLTFExporter reads its Blob back with FileReader, which Node does not have.
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((buf) => {
      this.result = buf;
      this.onloadend?.();
    });
  }
};

/* ───────────── seeded randomness and noise ───────────── */

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** 3D value noise with smooth interpolation, from a hashed lattice. */
function hash3(x, y, z, seed) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + seed * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
function noise3(x, y, z, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = fade(x - xi);
  const yf = fade(y - yi);
  const zf = fade(z - zi);
  const l = (a, b, t) => a + (b - a) * t;
  const c = (dx, dy, dz) => hash3(xi + dx, yi + dy, zi + dz, seed);
  return l(
    l(l(c(0, 0, 0), c(1, 0, 0), xf), l(c(0, 1, 0), c(1, 1, 0), xf), yf),
    l(l(c(0, 0, 1), c(1, 0, 1), xf), l(c(0, 1, 1), c(1, 1, 1), xf), yf),
    zf,
  );
}
function fbm(x, y, z, seed, octaves = 4) {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * (noise3(x * f, y * f, z * f, seed + i * 17) * 2 - 1);
    amp *= 0.5;
    f *= 2.03;
  }
  return sum;
}

/* ───────────── crystal rocks (v2: signed distance field) ───────────── */

/**
 * A chunk of ice, described as a signed distance field and then meshed by casting a ray from the centre in every
 * direction of a dense sphere. The body is a rounded block (broad, slightly domed faces with soft edges, like a
 * tumbled ice cube), cut by a few soft fracture planes (big flat broken faces), then roughened: a fine dent noise
 * everywhere, and coarse ridged chipping only where a mask says this part of the rim broke off.
 */
const smax = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
};
function roundedBox(p, half, round) {
  const qx = Math.abs(p.x) - half[0] + round;
  const qy = Math.abs(p.y) - half[1] + round;
  const qz = Math.abs(p.z) - half[2] + round;
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  const oz = Math.max(qz, 0);
  return Math.hypot(ox, oy, oz) + Math.min(Math.max(qx, qy, qz), 0) - round;
}

function rockSdf(spec) {
  const r = rng(spec.seed);
  // A random tilt of the block, so no face lines up with the axes.
  const ax = r() * Math.PI;
  const ay = r() * Math.PI;
  const az = r() * Math.PI;
  const rot = (p) => {
    let { x, y, z } = p;
    let c = Math.cos(ax);
    let s = Math.sin(ax);
    [y, z] = [y * c - z * s, y * s + z * c];
    c = Math.cos(ay);
    s = Math.sin(ay);
    [x, z] = [x * c + z * s, -x * s + z * c];
    c = Math.cos(az);
    s = Math.sin(az);
    [x, y] = [x * c - y * s, x * s + y * c];
    return { x, y, z };
  };
  const planes = [];
  for (let i = 0; i < spec.cuts; i++) {
    const n = new Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize();
    planes.push({ n, d: spec.cutDepth[0] + r() * (spec.cutDepth[1] - spec.cutDepth[0]) });
  }
  return (p) => {
    const q = rot(p);
    // a slight bulge, so faces are domed and never dead flat
    const bulge = fbm(q.x * 0.8, q.y * 0.8, q.z * 0.8, spec.seed + 5, 2) * spec.lump;
    let d = roundedBox(q, spec.half, spec.round) - bulge;
    for (const { n, d: off } of planes)
      d = smax(d, p.x * n.x + p.y * n.y + p.z * n.z - off, spec.cutSoft);
    return d;
  };
}

function rockGeometry(spec) {
  const sdf = rockSdf(spec);
  let g = new IcosahedronGeometry(1, spec.detail);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const pos = g.attributes.position;
  const dir = new Vector3();
  const p = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    dir.fromBufferAttribute(pos, i).normalize();
    // bisection along the ray: inside at 0, outside at 3
    let lo = 0;
    let hi = 3;
    for (let k = 0; k < 28; k++) {
      const mid = (lo + hi) / 2;
      p.copy(dir).multiplyScalar(mid);
      if (sdf(p) < 0) lo = mid;
      else hi = mid;
    }
    let rad = (lo + hi) / 2;
    p.copy(dir).multiplyScalar(rad);
    // chipped rims: coarse ridged noise, only where the mask is high
    const mask = Math.max(0, fbm(p.x * 1.3, p.y * 1.3, p.z * 1.3, spec.seed + 71, 2) * 2.2 - 0.25);
    const ridge = 1 - Math.abs(fbm(p.x * 5.5, p.y * 5.5, p.z * 5.5, spec.seed + 13, 4) * 2);
    rad -= Math.min(1, mask) * Math.pow(Math.max(0, ridge), 3) * spec.chip;
    // fine dents everywhere
    rad += fbm(p.x * 14, p.y * 14, p.z * 14, spec.seed + 29, 3) * spec.dent;
    pos.setXYZ(i, dir.x * rad, dir.y * rad, dir.z * rad);
  }

  // Centre and normalise to a 1 m tall rock, so placement in the app is uniform.
  g.computeBoundingBox();
  const box = g.boundingBox;
  const centre = box.getCenter(new Vector3());
  const height = box.max.y - box.min.y;
  g.translate(-centre.x, -centre.y, -centre.z);
  g.scale(1 / height, 1 / height, 1 / height);
  g.computeVertexNormals();

  // Box-projected UVs for the tiling crack and frost maps.
  const uv = new Float32Array(pos.count * 2);
  const nrm = g.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nrm.getX(i));
    const ny = Math.abs(nrm.getY(i));
    const nz = Math.abs(nrm.getZ(i));
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const [u, w] = nx > ny && nx > nz ? [z, y] : ny > nz ? [x, z] : [x, y];
    uv[i * 2] = u * 0.9 + 0.5;
    uv[i * 2 + 1] = w * 0.9 + 0.5;
  }
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  return g;
}

function crystalMaterial() {
  return new MeshPhysicalMaterial({
    name: 'Crystal',
    color: new Color('#eef3f5'),
    roughness: 0.06,
    metalness: 0,
    transmission: 1,
    thickness: 0.5,
    ior: 1.5,
    dispersion: 5,
    iridescence: 0.6,
    iridescenceIOR: 1.3,
    iridescenceThicknessMinimum: 180,
    iridescenceThicknessMaximum: 620,
    attenuationColor: new Color('#dce8ee'),
    attenuationDistance: 4,
    specularIntensity: 1,
  });
}

const ROCKS = [
  {
    name: 'rock-a',
    seed: 11,
    detail: 30,
    half: [0.62, 0.78, 0.5],
    round: 0.16,
    lump: 0.06,
    cuts: 6,
    cutDepth: [0.4, 0.58],
    cutSoft: 0.025,
    chip: 0.044,
    dent: 0.0012,
  },
  {
    name: 'rock-b',
    seed: 23,
    detail: 30,
    half: [0.75, 0.6, 0.55],
    round: 0.18,
    lump: 0.07,
    cuts: 6,
    cutDepth: [0.38, 0.6],
    cutSoft: 0.02,
    chip: 0.048,
    dent: 0.0012,
  },
  {
    name: 'rock-c',
    seed: 37,
    detail: 30,
    half: [0.55, 0.8, 0.48],
    round: 0.15,
    lump: 0.06,
    cuts: 5,
    cutDepth: [0.42, 0.62],
    cutSoft: 0.03,
    chip: 0.04,
    dent: 0.0012,
  },
  {
    name: 'rock-d',
    seed: 51,
    detail: 30,
    half: [0.68, 0.68, 0.6],
    round: 0.19,
    lump: 0.08,
    cuts: 7,
    cutDepth: [0.4, 0.58],
    cutSoft: 0.02,
    chip: 0.048,
    dent: 0.0012,
  },
  {
    name: 'rock-e',
    seed: 67,
    detail: 30,
    half: [0.66, 0.74, 0.44],
    round: 0.15,
    lump: 0.05,
    cuts: 5,
    cutDepth: [0.36, 0.58],
    cutSoft: 0.025,
    chip: 0.04,
    dent: 0.0012,
  },
  {
    name: 'rock-f',
    seed: 83,
    detail: 30,
    half: [0.78, 0.62, 0.58],
    round: 0.18,
    lump: 0.07,
    cuts: 6,
    cutDepth: [0.42, 0.62],
    cutSoft: 0.02,
    chip: 0.044,
    dent: 0.0012,
  },
  // the core: bigger faces, more breaks, finer mesh
  {
    name: 'rock-core',
    seed: 211,
    detail: 50,
    half: [0.72, 0.8, 0.5],
    round: 0.2,
    lump: 0.05,
    cuts: 6,
    cutDepth: [0.46, 0.64],
    cutSoft: 0.02,
    chip: 0.028,
    dent: 0.001,
  },
  // shards: thin sharp splinters for progress and the reward moments
  {
    name: 'shard-a',
    seed: 131,
    detail: 16,
    half: [0.3, 0.8, 0.22],
    round: 0.07,
    lump: 0.04,
    cuts: 5,
    cutDepth: [0.15, 0.4],
    cutSoft: 0.015,
    chip: 0.02,
    dent: 0.0008,
  },
  {
    name: 'shard-b',
    seed: 149,
    detail: 16,
    half: [0.45, 0.55, 0.3],
    round: 0.08,
    lump: 0.04,
    cuts: 5,
    cutDepth: [0.2, 0.42],
    cutSoft: 0.015,
    chip: 0.02,
    dent: 0.0008,
  },
];

/* ───────────── emblems (the shape held inside each crystal) ───────────── */

/**
 * Each crystal holds the same icon its tab wears in the dock, so what a crystal opens can be read at a glance. The
 * icons are lucide's own outlines (`lucide-react`, already a dependency), read at build time: every stroke becomes a
 * soft rounded tube, like the icon drawn in frosted glass, and the app ships only the finished mesh.
 */
const EMBLEM_ICONS = {
  monitor: 'inbox',
  review: 'git-compare',
  notes: 'kanban',
  kpi: 'target',
  plant: 'layout-dashboard',
  router: 'activity',
  train: 'send',
  printer: 'hammer',
  ship: 'gem',
  calendar: 'calendar-check',
  toolbox: 'settings',
  cabinet: 'scroll-text',
  // The core opens Overview, so it wears Overview's icon; the bench (Cockpit) wears the helpers' robot.
  core: 'layout-dashboard',
  bench: 'bot',
};

const LUCIDE = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'node_modules',
  'lucide-react',
  'dist',
  'esm',
  'icons',
);
async function iconNodes(name) {
  const mod = await import(join(LUCIDE, `${name}.mjs`));
  return mod.__iconData.node;
}

/** Points along an SVG elliptical arc, from its endpoint form (SVG 1.1 implementation notes, F.6.5). */
function arcPoints(x1, y1, rx, ry, phiDeg, large, sweep, x2, y2) {
  const phi = (phiDeg * Math.PI) / 180;
  const cp = Math.cos(phi);
  const sp = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cp * dx + sp * dy;
  const y1p = -sp * dx + cp * dy;
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  if (rx === 0 || ry === 0) return [[x2, y2]];
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) {
    rx *= Math.sqrt(lam);
    ry *= Math.sqrt(lam);
  }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let co = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) co = -co;
  const cxp = (co * rx * y1p) / ry;
  const cyp = (-co * ry * x1p) / rx;
  const cx = cp * cxp - sp * cyp + (x1 + x2) / 2;
  const cy = sp * cxp + cp * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= Math.PI * 2;
  if (sweep && dt < 0) dt += Math.PI * 2;
  const n = Math.max(4, Math.ceil((Math.abs(dt) * Math.max(rx, ry)) / 0.35));
  const out = [];
  for (let i = 1; i <= n; i++) {
    const t = t1 + (dt * i) / n;
    const ex = rx * Math.cos(t);
    const ey = ry * Math.sin(t);
    out.push([cp * ex - sp * ey + cx, sp * ex + cp * ey + cy]);
  }
  return out;
}

/** An SVG path `d` as polylines in icon units: one array of [x, y] per subpath, with `closed` set by Z. */
function pathPolylines(d) {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/g) ?? [];
  const lines = [];
  let cur = null;
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let lastCtrl = null;
  let i = 0;
  let cmd = '';
  const num = () => parseFloat(tokens[i++]);
  const flag = () => {
    // Arc flags may be packed ("01"): take one digit.
    const t = tokens[i];
    if (t.length > 1 && /^[01]/.test(t)) {
      tokens[i] = t.slice(1);
      return Number(t[0]);
    }
    i++;
    return Number(t);
  };
  const start = (px, py) => {
    cur = [[px, py]];
    cur.closed = false;
    lines.push(cur);
  };
  const to = (px, py) => {
    if (!cur) start(x, y);
    cur.push([px, py]);
  };
  const cubic = (x1, y1, x2, y2, ex, ey) => {
    const n = 10;
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const u = 1 - t;
      to(
        u * u * u * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * ex,
        u * u * u * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * ey,
      );
    }
  };
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? x : 0;
    const oy = rel ? y : 0;
    switch (cmd.toUpperCase()) {
      case 'M': {
        x = ox + num();
        y = oy + num();
        sx = x;
        sy = y;
        start(x, y);
        // Further pairs after a moveto are linetos.
        cmd = rel ? 'l' : 'L';
        lastCtrl = null;
        break;
      }
      case 'L':
        x = ox + num();
        y = oy + num();
        to(x, y);
        lastCtrl = null;
        break;
      case 'H':
        x = (rel ? x : 0) + num();
        to(x, y);
        lastCtrl = null;
        break;
      case 'V':
        y = (rel ? y : 0) + num();
        to(x, y);
        lastCtrl = null;
        break;
      case 'C': {
        const x1 = ox + num();
        const y1 = oy + num();
        const x2 = ox + num();
        const y2 = oy + num();
        const ex = ox + num();
        const ey = oy + num();
        cubic(x1, y1, x2, y2, ex, ey);
        lastCtrl = [x2, y2];
        x = ex;
        y = ey;
        break;
      }
      case 'S': {
        const x1 = lastCtrl ? 2 * x - lastCtrl[0] : x;
        const y1 = lastCtrl ? 2 * y - lastCtrl[1] : y;
        const x2 = ox + num();
        const y2 = oy + num();
        const ex = ox + num();
        const ey = oy + num();
        cubic(x1, y1, x2, y2, ex, ey);
        lastCtrl = [x2, y2];
        x = ex;
        y = ey;
        break;
      }
      case 'Q': {
        const qx = ox + num();
        const qy = oy + num();
        const ex = ox + num();
        const ey = oy + num();
        cubic(
          x + (2 / 3) * (qx - x),
          y + (2 / 3) * (qy - y),
          ex + (2 / 3) * (qx - ex),
          ey + (2 / 3) * (qy - ey),
          ex,
          ey,
        );
        lastCtrl = null;
        x = ex;
        y = ey;
        break;
      }
      case 'A': {
        const rx = num();
        const ry = num();
        const rot = num();
        const large = flag();
        const sweep = flag();
        const ex = ox + num();
        const ey = oy + num();
        for (const [px, py] of arcPoints(x, y, rx, ry, rot, large, sweep, ex, ey)) to(px, py);
        x = ex;
        y = ey;
        lastCtrl = null;
        break;
      }
      case 'Z':
        if (cur) {
          to(sx, sy);
          cur.closed = true;
        }
        x = sx;
        y = sy;
        cur = null;
        lastCtrl = null;
        break;
      default:
        throw new Error(`unsupported path command ${cmd} in ${d}`);
    }
  }
  return lines.filter((l) => l.length > 1);
}

function roundRectPolyline(x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  const d = r
    ? `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`
    : `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
  return pathPolylines(d);
}

/** Every lucide element as polylines in icon units (24 × 24, y down). */
function elementPolylines([tag, a]) {
  const n = (k, fallback = 0) => (a[k] === undefined ? fallback : parseFloat(a[k]));
  switch (tag) {
    case 'path':
      return pathPolylines(a.d);
    case 'line': {
      const l = [
        [n('x1'), n('y1')],
        [n('x2'), n('y2')],
      ];
      l.closed = false;
      return [l];
    }
    case 'polyline':
    case 'polygon': {
      const v = a.points
        .trim()
        .split(/[\s,]+/)
        .map(Number);
      const l = [];
      for (let i = 0; i < v.length; i += 2) l.push([v[i], v[i + 1]]);
      if (tag === 'polygon') l.push([v[0], v[1]]);
      l.closed = tag === 'polygon';
      return [l];
    }
    case 'circle':
    case 'ellipse': {
      const cx = n('cx');
      const cy = n('cy');
      const rx = tag === 'circle' ? n('r') : n('rx');
      const ry = tag === 'circle' ? n('r') : n('ry');
      const seg = Math.max(24, Math.ceil(Math.max(rx, ry) * 10));
      const l = [];
      for (let i = 0; i <= seg; i++) {
        const t = (i / seg) * Math.PI * 2;
        l.push([cx + Math.cos(t) * rx, cy + Math.sin(t) * ry]);
      }
      l.closed = true;
      return [l];
    }
    case 'rect':
      return roundRectPolyline(n('x'), n('y'), n('width'), n('height'), n('rx', n('ry', 0)));
    default:
      throw new Error(`unsupported lucide element ${tag}`);
  }
}

/** Drops points closer than `eps` to the previous one, so tubes never get zero-length segments. */
function dedupe(line, eps = 0.02) {
  const out = [line[0]];
  for (const p of line.slice(1)) {
    const q = out[out.length - 1];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) > eps) out.push(p);
  }
  out.closed = line.closed;
  return out;
}

/** Splits a polyline where it turns sharply, so each run is one smooth tube and the corners get a round joint. */
function smoothRuns(line, maxTurnDeg = 28) {
  const runs = [];
  let run = [line[0]];
  const corners = [];
  for (let i = 1; i < line.length; i++) {
    run.push(line[i]);
    if (i === line.length - 1) break;
    const [ax, ay] = line[i - 1];
    const [bx, by] = line[i];
    const [cx, cy] = line[i + 1];
    const u = Math.atan2(by - ay, bx - ax);
    const v = Math.atan2(cy - by, cx - bx);
    let turn = Math.abs(v - u);
    if (turn > Math.PI) turn = Math.PI * 2 - turn;
    if ((turn * 180) / Math.PI > maxTurnDeg) {
      runs.push(run);
      corners.push(line[i]);
      run = [line[i]];
    }
  }
  runs.push(run);
  return { runs, corners };
}

/** Icon units to emblem units: centred, 1 unit across, y up. */
const ICON_SCALE = 1 / 22;
const toV3 = ([x, y]) => new Vector3((x - 12) * ICON_SCALE, (12 - y) * ICON_SCALE, 0);
/** Tube radius: lucide's stroke is 2 of 24; a touch thicker, so the icon still reads through the glass. */
const TUBE_R = 1.35 * ICON_SCALE;

function tubeOf(points, closed) {
  const pts = points.map(toV3);
  if (closed && pts.length > 2 && pts[0].distanceTo(pts[pts.length - 1]) < 1e-3) pts.pop();
  if (pts.length === 2) {
    const curve = new LineCurve3(pts[0], pts[1]);
    return new TubeGeometry(curve, 2, TUBE_R, 14, false);
  }
  const curve = new CatmullRomCurve3(pts, closed, 'centripetal', 0.1);
  let length = 0;
  for (let i = 1; i < pts.length; i++) length += pts[i].distanceTo(pts[i - 1]);
  const segments = Math.max(8, Math.ceil(length / 0.02));
  return new TubeGeometry(curve, segments, TUBE_R, 14, closed);
}

function capAt(p) {
  const g = new SphereGeometry(TUBE_R, 14, 10);
  const v = toV3(p);
  g.translate(v.x, v.y, v.z);
  return g;
}

/** Strips a geometry to position + normal, so every part merges. */
function plain(g) {
  const out = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(out.attributes))
    if (name !== 'position' && name !== 'normal') out.deleteAttribute(name);
  return out;
}

async function emblemMesh(id) {
  const nodes = await iconNodes(EMBLEM_ICONS[id]);
  const parts = [];
  for (const node of nodes) {
    for (const raw of elementPolylines(node)) {
      const line = dedupe(raw);
      if (line.length < 2) continue;
      const whole = line.closed;
      const { runs, corners } = smoothRuns(line);
      if (whole && runs.length === 1) {
        parts.push(tubeOf(line, true));
        continue;
      }
      for (const run of runs) if (run.length > 1) parts.push(tubeOf(run, false));
      for (const c of corners) parts.push(capAt(c));
      if (!whole) {
        parts.push(capAt(line[0]));
        parts.push(capAt(line[line.length - 1]));
      } else parts.push(capAt(line[0]));
    }
  }
  const merged = mergeGeometries(parts.map(plain));
  if (!merged) throw new Error(`emblem ${id}: nothing to merge`);
  const geo = mergeVertices(merged, 1e-4);
  const group = new Group();
  group.name = id;
  const mat = new MeshStandardMaterial({
    name: 'Emblem',
    color: new Color('#b9b6d6'),
    roughness: 0.45,
    metalness: 0,
  });
  const m = new Mesh(geo, mat);
  m.name = `${id}-0`;
  group.add(m);
  return group;
}

/* ───────────── PNG writer ───────────── */

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * The pixel crystal: a 24×24 hand-drawn gem. Characters map to colours; '.' is clear.
 * K outline, W white, I ice, S shade, D deep shade, O/P/C rainbow edge pixels (orange, pink, cyan), Y sparkle.
 */
const PIXEL = [
  '........................',
  '...........Y............',
  '..........YYY...........',
  '...........Y............',
  '.........KKKKKK.........',
  '.......KKWWWIIIKK.......',
  '.....KKWWWWWIIISSKK.....',
  '....KOWWWWWWIIISSSDK....',
  '...KOWWWWWWWIIISSSDDK...',
  '...KPWWWWWWIIIISSSDDK...',
  '..KPWWWWWWIIIIISSSDDDK..',
  '..KOWWWWWIIIISSSSDDDDK..',
  '..KCIIIIIIIISSSSSDDDDK..',
  '..KCIIIIIIISSSSSDDDDDK..',
  '..KCSSIIIISSSSSDDDDDDK..',
  '...KCSSSSSSSSSDDDDDDK...',
  '...KCCSSSSSSSDDDDDDDK...',
  '....KCCSSSSSDDDDDDDK....',
  '.....KKCSSSDDDDDDKK.....',
  '.......KKSSDDDDKK.......',
  '.........KKKKKK.........',
  '........................',
  '...C...............Y....',
  '........................',
];
const PIXEL_COLOURS = {
  K: [18, 18, 26, 255],
  W: [250, 252, 255, 255],
  I: [204, 232, 246, 255],
  S: [150, 178, 196, 255],
  D: [96, 104, 132, 255],
  O: [255, 138, 76, 255],
  P: [255, 120, 196, 255],
  C: [86, 214, 255, 255],
  Y: [120, 220, 255, 255],
};
function pixelSprite(scale = 8) {
  const n = PIXEL.length;
  const size = n * scale;
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const ch = PIXEL[Math.floor(y / scale)][Math.floor(x / scale)];
      const c = PIXEL_COLOURS[ch] ?? [0, 0, 0, 0];
      buf.set(c, (y * size + x) * 4);
    }
  }
  return { size, buf };
}

/* ───────────── export ───────────── */

async function exportGlb(object, file) {
  const scene = new Scene();
  scene.add(object);
  const data = await new GLTFExporter().parseAsync(scene, {
    binary: true,
    copyright: 'Relay, generated by scripts/gen-crystals.mjs',
  });
  const packed = await meshoptPack(new Uint8Array(data));
  writeFileSync(join(MODELS, file), packed);
  return packed.byteLength;
}

/**
 * EXT_meshopt_compression for a dense rock: keep every vertex (the detail is the point),
 * reorder for the GPU cache, quantise positions, normals and UVs to 16/8/12-bit, and let meshopt's codec squeeze
 * the buffers. Quantised positions put their dequantise scale on the node; `assets.ts` bakes it back into float
 * geometry once on load. The browser decodes with three's bundled meshopt decoder.
 */
async function meshoptPack(glb) {
  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression])
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  const doc = await io.readBinary(glb);
  await doc.transform(
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    quantize({ quantizePosition: 16, quantizeNormal: 8, quantizeTexcoord: 12 }),
  );
  doc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  return io.writeBinary(doc);
}

const crystals = new Group();
crystals.name = 'crystals';
const mat = crystalMaterial();
for (const spec of ROCKS) {
  const mesh = new Mesh(rockGeometry(spec), mat);
  mesh.name = spec.name;
  crystals.add(mesh);
}
const emblems = new Group();
emblems.name = 'emblems';
for (const id of Object.keys(EMBLEM_ICONS)) emblems.add(await emblemMesh(id));

const sizes = {
  'crystals.glb': await exportGlb(crystals, 'crystals.glb'),
  'emblems.glb': await exportGlb(emblems, 'emblems.glb'),
};
const sprite = pixelSprite();
writeFileSync(join(TEXTURES, 'pixel-crystal.png'), png(sprite.size, sprite.size, sprite.buf));
console.log('models', sizes);
console.log('textures pixel-crystal.png');
