import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import type { InstancedMesh } from 'three';
import {
  Color,
  MathUtils,
  Matrix4,
  MeshPhysicalMaterial,
  Quaternion,
  TetrahedronGeometry,
  Vector3,
  type Group,
  type Mesh,
  type Texture,
} from 'three';
import { playGlass } from '@/lib/sound/glass';
import type { QualityTier } from '../environment/quality';
import type { Tone } from '../signals';
import type { CrystalAssets, RockName } from './assets';
import { cachedShards, cutWhenIdle, shardsOf, type Shard } from './fracture';
import { glassMaterial } from './glass';
import { LightPool } from './LightPool';

/** Small deterministic random from a string, so each crystal keeps its own turn and phase. */
export function seedOf(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

/** The emblem's colour when its tab needs attention: the icon itself warms up, so the cue sits inside the glass. */
const TONE_EMBLEM: Record<Tone, string | null> = {
  idle: null,
  ok: null,
  warn: '#f0b13c',
  bad: '#ff5a4a',
};

/** What a crystal is doing: resting, held down (cracking), broken open, or coming back together. */
export type BreakState = 'whole' | 'pressed' | 'broken';

const SHATTER_S = 1.1;
const REFORM_S = 0.9;
/** A glint: a bright strip of the studio sweeping across the faces. */
const GLINT_S = 1.4;
/** A pulse: a live event on this crystal's tab. */
const PULSE_S = 0.9;
/** Drag on a flying piece (1/s): it leaves fast and slows, like glass flung through thick air. */
const DRAG = 3;
/** Pull down on a flying piece, rock units/s². */
const GRAVITY = 0.45;
/** How far a piece launched at 1 unit/s has gone after `u` seconds, given the drag. */
const flown = (u: number) => (1 - Math.exp(-DRAG * u)) / DRAG;
const CHIPS = 36;
const chipGeometry = new TetrahedronGeometry(0.035, 0);
const m4 = new Matrix4();
const v3 = new Vector3();
const s3 = new Vector3();
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const fract = (x: number) => x - Math.floor(x);
const qa = new Quaternion();
const qb = new Quaternion();
const qTumble = new Quaternion();
const axisTmp = new Vector3();

/**
 * One crystal: a generated rock of clear ice holding its tab's icon, floating. Drawn about its base: the rock's centre
 * is `centre` metres above it.
 *
 * Floating: it bobs, breathes, rocks and tumbles slowly on its own axis, always swinging back so the icon reads, and
 * leans towards the pointer. Every so often a glint sweeps across it. A `pulse` (a live event) makes it pop.
 *
 * Breaking: held down, it trembles and frosts as its cracks open. Opened, it bursts into real pieces (`fracture.ts`)
 * that tumble outward while the icon drops away; when the visitor comes back, the pieces fly home.
 * Under reduced motion it never moves or breaks.
 */
export function Crystal({
  assets,
  rock,
  emblem,
  scale,
  centre,
  quality,
  dark,
  animate,
  tone = 'idle',
  seed,
  spin = 1,
  still = false,
  state = 'whole',
  spread = 1,
  pool = true,
  pulse = 0,
  sound = true,
}: {
  assets: CrystalAssets;
  rock: RockName;
  /** The icon held inside; none for a bare shard. */
  emblem?: string;
  scale: number;
  centre: number;
  quality: QualityTier;
  dark: boolean;
  animate: boolean;
  tone?: Tone;
  seed: number;
  spin?: number;
  /** Off-duty worlds: slow, small motion. */
  still?: boolean;
  state?: BreakState;
  /** How far the pieces fly when broken: 1 bursts them away; less opens the glass around the emblem, which stays. */
  spread?: number;
  /** The shadow and light pool on the floor. Off for shards that orbit something. */
  pool?: boolean;
  /** Bumped by a live event on this crystal's tab: it pops and glints. */
  pulse?: number;
  /** Glass sounds when it breaks and mends. Off for shards that break along with something else. */
  sound?: boolean;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const scene = useThree((s) => s.scene);
  const geometry = assets.rock(rock);
  const material = useMemo(() => glassMaterial({ quality, dark, scale }), [quality, dark, scale]);
  // The fresh fracture faces: frosted ice, so a broken piece shows where it split.
  const inside = useMemo(
    () => glassMaterial({ quality, dark, scale, frost: true }),
    [quality, dark, scale],
  );
  // A broken piece's own outer skin: clearer, so the pieces read as glass, not frosted plastic.
  const skin = useMemo(
    () => glassMaterial({ quality, dark, scale, shard: true }),
    [quality, dark, scale],
  );
  useEffect(
    () => () => {
      material.dispose();
      inside.dispose();
      skin.dispose();
    },
    [material, inside, skin],
  );
  // The pieces are cut in idle time after load; a break before that cuts them at once.
  const [cut, setCut] = useState<{ rock: string; shards: Shard[] } | null>(null);
  const shards = (cut?.rock === rock ? cut.shards : cachedShards(rock)) ?? [];
  const ready = shards.length > 0;
  useEffect(() => {
    if (ready) return;
    if (state === 'broken') {
      setCut({ rock, shards: shardsOf(rock, geometry) });
      return;
    }
    return cutWhenIdle(rock, geometry, (s) => setCut({ rock, shards: s }));
  }, [ready, state, rock, geometry]);
  // The glitter: tiny chips flung from the struck front, faster and further than the pieces.
  const chips = useMemo(() => {
    let s = Math.floor(seed * 1e6) || 7;
    const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    return Array.from({ length: CHIPS }, () => {
      const dir = new Vector3(r() - 0.5, r() - 0.4, r() * 0.9 + 0.1).normalize();
      return {
        from: new Vector3((r() - 0.5) * 0.5, (r() - 0.5) * 0.6, 0.15 + r() * 0.2),
        dir,
        speed: 6 + r() * 7,
        axis: new Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(),
        spin: 6 + r() * 10,
        size: 0.5 + r() * 1.3,
      };
    });
  }, [seed]);
  const toneColour = TONE_EMBLEM[tone];
  const inner = useMemo(() => {
    if (!emblem) return null;
    const g = assets.emblem(emblem);
    // Frosted, softly lit from within: the icon reads through the ice like the clover in a paperweight.
    const mat = new MeshPhysicalMaterial({
      color: new Color(dark ? '#f1efff' : '#7d7bb3'),
      roughness: 0.42,
      metalness: 0,
      sheen: 0.6,
      sheenRoughness: 0.5,
      sheenColor: new Color(dark ? '#ffffff' : '#e9e6ff'),
      clearcoat: 0.3,
      emissive: new Color(dark ? '#a99cff' : '#3d3a78'),
      emissiveIntensity: dark ? 0.7 : 0.12,
      envMapIntensity: 1.1,
    });
    // The emblem never takes the hover glow: the glass does.
    mat.userData.noGlow = true;
    g.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh) m.material = mat;
    });
    return { group: g, mat };
  }, [assets, emblem, dark]);
  useEffect(() => () => inner?.mat.dispose(), [inner]);
  // Attention: the icon itself turns amber or red and glows.
  useEffect(() => {
    if (!inner) return;
    const { mat } = inner;
    if (toneColour) {
      mat.color.set(toneColour);
      mat.emissive.set(toneColour);
      mat.emissiveIntensity = dark ? 0.9 : 0.55;
    } else {
      mat.color.set(dark ? '#f1efff' : '#7d7bb3');
      mat.emissive.set(dark ? '#a99cff' : '#3d3a78');
      mat.emissiveIntensity = dark ? 0.7 : 0.12;
    }
    invalidate();
  }, [inner, toneColour, dark, invalidate]);

  const body = useRef<Group>(null);
  const whole = useRef<Mesh>(null);
  const pieces = useRef<Group>(null);
  const chipMesh = useRef<InstancedMesh>(null);
  const emblemRef = useRef<Group>(null);
  const phase = seed * Math.PI * 2;
  // Off-duty worlds move slowly but still break: a click always answers.
  const breakable = animate;
  // 0 whole … 1 fully burst. Moves towards the target over time, so a reform starts from wherever the burst got to.
  const burst = useRef(0);
  const brokeAt = useRef(0);
  const mending = useRef(false);
  const pressedFor = useRef(0);
  const tilt = useRef({ x: 0, y: 0 });
  const bob = useRef(0);
  const clock = useRef(seed * 50);
  const glint = useRef({ next: 3 + seed * 9, at: -10 });
  const pop = useRef({ seen: pulse, at: -10 });
  // A tumble axis of its own, mostly sideways so the icon swings rather than spins in place.
  const axis = useMemo(
    () => new Vector3(Math.cos(phase), 0.35 + seed * 0.4, Math.sin(phase * 1.7)).normalize(),
    [phase, seed],
  );

  useEffect(() => invalidate(), [invalidate, material, state]);

  useFrame(({ pointer }, dt) => {
    const b = body.current;
    if (!b) return;
    const step = Math.min(dt, 0.1);
    const moving = animate;
    const pace = still ? 0.3 : 1;
    if (moving) clock.current += step * pace;
    const t = clock.current;

    // Each crystal reflects the studio through its own envMap, so its glint can turn the studio for it alone.
    const env = scene.environment as Texture | null;
    for (const m of [material, inside, skin]) {
      if (m.envMap === env) continue;
      m.envMap = env;
      m.needsUpdate = true;
    }

    // A new pulse: pop and glint now.
    if (pulse !== pop.current.seen) {
      pop.current = { seen: pulse, at: t };
      glint.current.at = t;
    }
    // Every 7–16 s a glint sweeps across.
    if (moving && t > glint.current.next) {
      glint.current.at = t;
      glint.current.next = t + 7 + fract(Math.sin(t * 12.9898 + seed * 78.233) * 43758.5453) * 9;
    }
    const g = (t - glint.current.at) / GLINT_S;
    const sweep = g >= 0 && g <= 1 ? easeInOut(g) * 1.6 - 0.8 : 0;
    material.envMapRotation.set(0, phase + sweep, 0);
    material.envMapIntensity =
      (dark ? 0.9 : 1.15) * (1 + (g >= 0 && g <= 1 ? Math.sin(g * Math.PI) * 0.8 : 0));
    if (g >= 0 && g <= 1.05) invalidate();

    const pp = (t - pop.current.at) / PULSE_S;
    const popK = pp >= 0 && pp <= 1 ? Math.sin(pp * Math.PI) * (1 - pp) * 0.18 : 0;

    if (moving) {
      // Leans towards the pointer, on a soft spring: the crystals notice you.
      tilt.current.x = MathUtils.damp(tilt.current.x, -pointer.y * 0.22, 3, step);
      tilt.current.y = MathUtils.damp(tilt.current.y, pointer.x * 0.32, 3, step);
      // Rocks about facing the viewer, and tumbles on its own axis in long swings that always come back.
      b.rotation.set(
        0.1 + Math.sin(t * 0.29 * spin + phase) * 0.16 + tilt.current.x,
        Math.sin(t * 0.17 * spin + phase) * 0.55 + tilt.current.y,
        -0.12 + Math.sin(t * 0.21 + phase * 2) * 0.12,
      );
      qTumble.setFromAxisAngle(axisTmp.copy(axis), Math.sin(t * 0.11 * spin + phase * 3) * 0.75);
      b.quaternion.multiply(qTumble);
      // Bob and breathe.
      bob.current = Math.sin(t * 0.55 + phase) * 0.7 + Math.sin(t * 0.23 + phase * 2) * 0.3;
      b.position.y = centre + bob.current * 0.12 * scale;
    }
    b.scale.setScalar(1 + (moving ? Math.sin(t * 0.8 + phase) * 0.012 : 0) + popK);

    // Held down: a tremble that grows, the ice frosts as cracks open.
    const pressing = breakable && state === 'pressed';
    pressedFor.current = pressing ? Math.min(1.5, pressedFor.current + step) : 0;
    const strain = Math.min(1, pressedFor.current / 1.2);
    if (pressing) {
      const amp = 0.012 + strain * 0.035;
      b.position.x = Math.sin(t * 61) * amp * scale;
      b.position.z = Math.cos(t * 47) * amp * scale * 0.6;
      invalidate();
    } else {
      b.position.x = 0;
      b.position.z = 0;
    }
    material.uniforms.uStrain.value = strain;

    // Burst and reform.
    // While a page covers the world (no animation) the pieces hold where they are, so coming back plays the mend.
    const goal = state === 'broken' ? 1 : 0;
    const before = burst.current;
    if (!animate) {
      /* frozen */
    } else if (goal > before) burst.current = Math.min(1, before + step / SHATTER_S);
    else if (goal < before) burst.current = Math.max(0, before - step / REFORM_S);
    const k = burst.current;
    if (k !== before || (k > 0 && k < 1)) invalidate();
    // The sound of it: a shatter as the first piece leaves, a mend as they start home (it rings as they meet).
    if (sound && before === 0 && k > 0) playGlass('shatter');
    if (sound && goal === 0 && before > 0 && k < before && !mending.current) {
      mending.current = true;
      playGlass('mend');
    }
    if (k === 0 || goal === 1) mending.current = false;

    const broken = k > 0.001;
    if (whole.current) whole.current.visible = !broken;
    // Seconds of flight: real time on the way out, eased on the way home (the pieces retrace their paths).
    const u = (goal === 1 ? k : easeInOut(k)) * SHATTER_S;
    const fly = flown(u) * spread;
    const fall = GRAVITY * u * u * spread;
    const turn = 1 - Math.exp(-2 * u);
    // Fully out and resting (Overview's core keeps its pieces): they hang in the air, drifting.
    if (goal === 1 && before < 1 && k >= 1) brokeAt.current = t;
    const hang = goal === 1 && k >= 1 ? Math.min(1, (t - brokeAt.current) / 2) : 0;
    if (hang > 0 && hang < 1) invalidate();
    if (pieces.current) {
      pieces.current.visible = broken;
      if (broken) {
        pieces.current.children.forEach((child, i) => {
          const sh = shards[i];
          if (!sh) return;
          const drift = hang * spread * 0.05;
          child.position.set(
            sh.centre.x + sh.dir.x * sh.speed * fly + Math.sin(t * 0.5 + i * 1.7) * drift,
            sh.centre.y + sh.dir.y * sh.speed * fly - fall + Math.sin(t * 0.4 + i) * drift,
            sh.centre.z + sh.dir.z * sh.speed * fly + Math.cos(t * 0.45 + i * 2.3) * drift,
          );
          qa.setFromAxisAngle(sh.axis, sh.spin * turn + hang * Math.sin(t * 0.3 + i) * 0.15);
          child.quaternion.copy(qa);
        });
      }
    }
    const chipsOn = broken && spread >= 0.5;
    if (chipMesh.current) {
      const cm = chipMesh.current;
      cm.visible = chipsOn;
      if (chipsOn) {
        // The glitter is gone by the time the pieces slow: it shrinks away as it flies.
        const life = Math.max(0, 1 - u / SHATTER_S);
        chips.forEach((c, i) => {
          v3.copy(c.from).addScaledVector(c.dir, c.speed * fly);
          v3.y -= fall * 1.6;
          qb.setFromAxisAngle(c.axis, c.spin * turn);
          s3.setScalar(c.size * life + 1e-4);
          cm.setMatrixAt(i, m4.compose(v3, qb, s3));
        });
        cm.instanceMatrix.needsUpdate = true;
      }
    }
    if (emblemRef.current) {
      // A burst drops the emblem; an opening (spread below 1) leaves it standing in the open glass.
      const drop = spread >= 1 ? k : 0;
      const e = 1 - Math.min(1, drop * 1.8);
      emblemRef.current.scale.setScalar(scale * 0.52 * Math.max(0.0001, e));
      emblemRef.current.position.y = -drop * 0.6 * scale;
    }
  });

  return (
    <group>
      {pool && (
        <group position={[0, centre, 0]}>
          <LightPool
            size={scale * 1.05}
            drop={scale * 0.8}
            dark={dark}
            tone={tone}
            seed={seed}
            animate={animate}
            heightRef={bob}
          />
        </group>
      )}
      <group ref={body} position={[0, centre, 0]} rotation={[0.1, Math.sin(phase) * 0.38, -0.12]}>
        <mesh ref={whole} geometry={geometry} material={material} scale={scale} />
        <group ref={pieces} scale={scale} visible={false}>
          {shards.map((sh, i) => (
            <mesh
              key={i}
              geometry={sh.geometry}
              material={[skin, inside]}
              position={[sh.centre.x, sh.centre.y, sh.centre.z]}
            />
          ))}
          <instancedMesh
            ref={chipMesh}
            args={[chipGeometry, skin, CHIPS]}
            visible={false}
            frustumCulled={false}
          />
        </group>
        {inner && (
          <group ref={emblemRef} scale={scale * 0.52}>
            <primitive object={inner.group} />
          </group>
        )}
      </group>
    </group>
  );
}
