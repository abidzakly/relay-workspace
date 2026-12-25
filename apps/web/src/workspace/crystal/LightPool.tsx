import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  NormalBlending,
  SRGBColorSpace,
  type Mesh,
  type MeshBasicMaterial,
} from 'three';
import type { Tone } from '../signals';

/**
 * What a crystal throws on the floor: a soft contact shadow right under it, and beside it, down and to the right, the
 * warm pool of light the glass focuses, with a thin rainbow at its rim. At night a violet glow instead.
 * Two flat decals; their textures are drawn once and shared by every crystal.
 */

type Kind = 'shadow' | 'caustic' | 'night';
const cache = new Map<Kind, CanvasTexture>();

function texture(kind: Kind): CanvasTexture {
  const hit = cache.get(kind);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  const blob = (x: number, y: number, r: number, stops: [number, string][], sx = 1, sy = 1) => {
    g.save();
    g.translate(x, y);
    g.scale(sx, sy);
    const grd = g.createRadialGradient(0, 0, 0, 0, 0, r);
    for (const [at, col] of stops) grd.addColorStop(at, col);
    g.fillStyle = grd;
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.fill();
    g.restore();
  };
  if (kind === 'shadow') {
    blob(128, 128, 124, [
      [0, 'rgba(40,40,48,0.55)'],
      [0.35, 'rgba(40,40,48,0.28)'],
      [0.7, 'rgba(40,40,48,0.07)'],
      [1, 'rgba(40,40,48,0)'],
    ]);
  } else if (kind === 'caustic') {
    // The rainbow rim first, a little larger, then the warm white core over it.
    blob(
      128,
      128,
      120,
      [
        [0, 'rgba(255,255,255,0)'],
        [0.62, 'rgba(255,190,150,0.0)'],
        [0.74, 'rgba(255,170,140,0.35)'],
        [0.82, 'rgba(190,220,255,0.35)'],
        [0.9, 'rgba(220,190,255,0.2)'],
        [1, 'rgba(255,255,255,0)'],
      ],
      1,
      0.62,
    );
    blob(
      128,
      128,
      100,
      [
        [0, 'rgba(255,253,246,1)'],
        [0.35, 'rgba(255,244,228,0.85)'],
        [0.7, 'rgba(255,232,214,0.3)'],
        [1, 'rgba(255,255,255,0)'],
      ],
      1,
      0.55,
    );
  } else {
    blob(128, 128, 124, [
      [0, 'rgba(170,150,255,0.5)'],
      [0.4, 'rgba(120,100,240,0.16)'],
      [1, 'rgba(0,0,0,0)'],
    ]);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  cache.set(kind, t);
  return t;
}

const TONE_TINT: Record<Tone, string | null> = {
  idle: null,
  ok: null,
  warn: '#ffc861',
  bad: '#ff7a6b',
};

/**
 * Floor decals for one crystal, `drop` metres under its centre. `height` (0 … 1) is how high it floats right now:
 * higher, and the shadow spreads and fades while the light pool sharpens. `shimmer` lets the caustic breathe.
 */
export function LightPool({
  size,
  drop,
  dark,
  tone = 'idle',
  seed,
  animate,
  heightRef,
}: {
  size: number;
  drop: number;
  dark: boolean;
  tone?: Tone;
  seed: number;
  animate: boolean;
  /** Read every frame: the crystal's current bob, -1 … 1. */
  heightRef: { current: number };
}) {
  const shadow = useRef<Mesh>(null);
  const pool = useRef<Mesh>(null);
  const tint = TONE_TINT[tone];
  const colour = useMemo(() => new Color(tint ?? '#ffffff'), [tint]);
  useEffect(() => {
    const m = pool.current?.material as MeshBasicMaterial | undefined;
    if (m) m.color.copy(colour);
  }, [colour]);

  useFrame(({ clock }) => {
    const h = heightRef.current;
    const s = shadow.current;
    if (s) {
      const k = 1 + h * 0.12;
      s.scale.set(size * k, size * k, 1);
      (s.material as MeshBasicMaterial).opacity = dark ? 0 : 0.85 - h * 0.18;
    }
    const p = pool.current;
    if (p) {
      const t = animate ? clock.elapsedTime : 0;
      const breathe =
        1 + Math.sin(t * 0.9 + seed * 20) * 0.04 + Math.sin(t * 2.3 + seed * 7) * 0.02;
      p.scale.set(size * 1.25 * breathe, size * 1.25 * (2 - breathe), 1);
      p.rotation.z = -0.5 + Math.sin(t * 0.21 + seed * 9) * 0.08;
      (p.material as MeshBasicMaterial).opacity = 0.6 * (0.9 - h * 0.12);
    }
  });

  return (
    <group position={[0, -drop, 0]} rotation={[-Math.PI / 2, 0, 0]}>
      <mesh ref={shadow} renderOrder={-2}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial
          map={texture('shadow')}
          transparent
          depthWrite={false}
          toneMapped={false}
          visible={!dark}
        />
      </mesh>
      <mesh ref={pool} position={[size * 0.32, -size * 0.28, 0.002]} renderOrder={-1}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial
          map={texture(dark ? 'night' : 'caustic')}
          transparent
          depthWrite={false}
          toneMapped={false}
          blending={dark ? AdditiveBlending : NormalBlending}
        />
      </mesh>
    </group>
  );
}
