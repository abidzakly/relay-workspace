import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import type { PerspectiveCamera } from 'three';
import { Color, DataTexture, ShaderMaterial, Vector2, type Mesh, type Texture } from 'three';
import type { QualityTier } from '../../environment/quality';
import { InkFluid } from './fluid';
import { BACKDROP_FRAGMENT, BACKDROP_VERTEX } from './shaders';

const blank = new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
blank.needsUpdate = true;

/**
 * The ink, shared: anything drawn over the paper that should turn paper-coloured inside the ink (the ring's type)
 * reads these uniforms.
 */
export const INK_UNIFORMS: {
  uInk: { value: Texture };
  uInkOn: { value: number };
  uInkTime: { value: number };
} = {
  uInk: { value: blank },
  uInkOn: { value: 0 },
  uInkTime: { value: 0 },
};

const GRID: Record<QualityTier, { sim: number; dye: number } | null> = {
  high: { sim: 128, dye: 384 },
  medium: { sim: 96, dye: 256 },
  low: null,
};

/**
 * Ink behind the world, flicked by the pointer: wherever the cursor passes, beads of indigo ink land on the paper with a white
 * glow at its edge and specks of light round the rim, then soaks away within a second.
 *
 * It is drawn on an opaque sheet just in front of the far plane, in place of the flat background, so the glass sees
 * it: the crystals bend and split the ink like they bend everything behind them. Off on the low tier and under reduced
 * motion (`enabled`).
 */
export function InkBackdrop({
  quality,
  dark,
  enabled,
}: {
  quality: QualityTier;
  dark: boolean;
  enabled: boolean;
}) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const mesh = useRef<Mesh>(null);
  const grid = enabled ? GRID[quality] : null;

  const fluid = useMemo(() => (grid ? new InkFluid(gl, grid) : null), [gl, grid]);
  useEffect(
    () => () => {
      fluid?.dispose();
      INK_UNIFORMS.uInk.value = blank;
      INK_UNIFORMS.uInkOn.value = 0;
    },
    [fluid],
  );
  useEffect(() => fluid?.resize(size.width / Math.max(1, size.height)), [fluid, size]);

  const material = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader: BACKDROP_VERTEX,
        fragmentShader: BACKDROP_FRAGMENT,
        uniforms: {
          uInk: { value: blank },
          uPaper: { value: new Color() },
          uInkDense: { value: new Color() },
          uInkColor: { value: new Color() },
          uInkFresh: { value: new Color() },
          uHalo: { value: new Color() },
          uHaloTint: { value: new Color() },
          uRes: { value: new Vector2(1, 1) },
          uTime: { value: 0 },
          uOn: { value: 0 },
        },
        depthWrite: true,
        fog: false,
        toneMapped: false,
      }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => {
    const u = material.uniforms;
    // Indigo ink on paper by day, lit violet where it is fresh; by night a milky lavender ink glowing violet.
    (u.uInkDense!.value as Color).set(dark ? '#d9d3ff' : '#2b2559');
    (u.uInkColor!.value as Color).set(dark ? '#e6e2ff' : '#3f3584');
    (u.uInkFresh!.value as Color).set(dark ? '#fbfaff' : '#6b5bd0');
    (u.uHalo!.value as Color).set(dark ? '#9b8cff' : '#ffffff');
    (u.uHaloTint!.value as Color).set(dark ? '#c9bfff' : '#b9adff');
    invalidate();
  }, [material, dark, invalidate]);

  // The pointer stirs the ink, wherever it moves over the page.
  useEffect(() => {
    if (!fluid) return;
    const el = gl.domElement;
    let last: { x: number; y: number } | null = null;
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      const x = (e.clientX - r.left) / r.width;
      const y = 1 - (e.clientY - r.top) / r.height;
      if (last && x >= -0.05 && x <= 1.05 && y >= -0.05 && y <= 1.05) {
        const dx = x - last.x;
        const dy = y - last.y;
        if (dx !== 0 || dy !== 0) {
          fluid.stir(x, y, dx, dy);
          invalidate();
        }
      }
      last = { x, y };
    };
    const leave = () => {
      last = null;
    };
    window.addEventListener('pointermove', move, { passive: true });
    document.addEventListener('pointerleave', leave);
    return () => {
      window.removeEventListener('pointermove', move);
      document.removeEventListener('pointerleave', leave);
    };
  }, [fluid, gl, invalidate]);

  useFrame((state, dt) => {
    const m = mesh.current;
    if (!m) return;
    const u = material.uniforms;
    // Pinned to the camera, just inside its far plane, filling the view.
    const dist = Math.min(camera.far * 0.92, 150);
    m.position.copy(camera.position);
    m.quaternion.copy(camera.quaternion);
    m.translateZ(-dist);
    const h = 2 * dist * Math.tan((camera.fov * Math.PI) / 360) * 1.02;
    m.scale.set(h * camera.aspect, h, 1);

    const bg = scene.background;
    if (bg instanceof Color) (u.uPaper!.value as Color).copy(bg);
    gl.getDrawingBufferSize(u.uRes!.value as Vector2);
    u.uTime!.value = state.clock.elapsedTime;
    INK_UNIFORMS.uInkTime.value = state.clock.elapsedTime;

    if (fluid) {
      const awake = fluid.awake;
      fluid.step(dt);
      u.uInk!.value = fluid.texture;
      INK_UNIFORMS.uInk.value = fluid.texture;
      const on = awake ? 1 : 0;
      u.uOn!.value = on;
      INK_UNIFORMS.uInkOn.value = on;
      if (awake) invalidate();
    }
  });

  return (
    <mesh ref={mesh} material={material} renderOrder={-1000} frustumCulled={false}>
      <planeGeometry args={[1, 1]} />
    </mesh>
  );
}
