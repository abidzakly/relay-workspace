import { useEffect, useSyncExternalStore } from 'react';
import { useThree } from '@react-three/fiber';
import {
  BackSide,
  BoxGeometry,
  Color,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
} from 'three';

/**
 * A photo studio, built in code, for the crystals to reflect: a pale paper room, lit like a still-life table. Clear ice
 * shows mostly what is behind it (the transmission pass) and reflects this room at its rims, so the room is kept soft
 * and bright: a big overhead softbox, two long side strips that draw the bright rim lines, a paper bounce in front, and
 * faint warm and cool gels low down that tint the edges. At night the same room in deep violet.
 * HDR values (above 1) for the lights, so highlights stay white after tone mapping.
 * Generated locally: a preset HDR would be an outbound request, which the CSP refuses.
 */
function studioScene(dark: boolean): Scene {
  const scene = new Scene();
  const room = new Mesh(
    new BoxGeometry(20, 12, 20),
    new MeshBasicMaterial({ color: new Color(dark ? '#0d0b1f' : '#8f8c86'), side: BackSide }),
  );
  scene.add(room);
  const panel = (w: number, h: number, color: string, k: number, at: [number, number, number]) => {
    const m = new Mesh(
      new PlaneGeometry(w, h),
      new MeshBasicMaterial({ color: new Color(color).multiplyScalar(k), side: DoubleSide }),
    );
    m.position.set(...at);
    m.lookAt(0, 0, 0);
    scene.add(m);
  };
  const L = dark ? 0.55 : 1;
  // the key: a big soft box overhead, a little forward
  panel(12, 6, '#ffffff', 4 * L, [0, 5.9, 1.5]);
  // paper bounce in front (the page the crystals float over) and the floor
  panel(16, 8, dark ? '#2a2550' : '#f1efe9', dark ? 0.7 : 1.5, [0, 0, 9.8]);
  panel(18, 18, dark ? '#141030' : '#e4e1da', dark ? 0.5 : 1.1, [0, -5.9, 0]);
  // long side strips: the clean bright lines down the rims
  panel(1.2, 10, '#ffffff', 7 * L, [-9.8, 0.5, 2]);
  panel(1, 10, '#ffffff', 6 * L, [9.8, 0.5, -1]);
  panel(0.6, 8, '#ffffff', 5 * L, [-3, 1, -9.8]);
  // black flags, as a photographer sets them: they draw the dark lines along the rims that give the ice its edge
  panel(3, 10, dark ? '#000000' : '#151517', 1, [-8.5, 0, -5]);
  panel(2.5, 10, dark ? '#000000' : '#18181a', 1, [8.5, 0, 4.5]);
  panel(14, 1.6, dark ? '#000000' : '#1c1c1f', 1, [0, -3.2, -9.6]);
  // gels: warm low right, cool upper left, a lilac behind — they colour the dispersion at the edges
  panel(4, 3, '#ffb27a', 2.2 * L, [7.5, -2.5, 6]);
  panel(4, 3, dark ? '#8f7bff' : '#9fd8ff', 2.2 * L, [-7, 3, 6]);
  panel(5, 2.5, dark ? '#6d5cff' : '#e3d4ff', 1.6 * L, [3, 2, -9.8]);
  return scene;
}

/** PMREM face size. */
const STUDIO_SIZE = 512;

/**
 * Sets the studio as the scene's environment: a PMREM cubemap with GGX-blurred mips, which the glass and the
 * emblems read. 512 faces and no pre-blur, so the rim lines stay crisp. Rebuilt when Wake/Dream changes.
 */
export function StudioEnvironment({ dark }: { dark: boolean }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    const generator = new PMREMGenerator(gl);
    const studio = studioScene(dark);
    const target = generator.fromScene(studio, 0, 0.1, 100, { size: STUDIO_SIZE });
    scene.environment = target.texture;
    invalidate();
    return () => {
      scene.environment = null;
      target.dispose();
      generator.dispose();
      studio.traverse((o) => {
        const m = o as Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          (m.material as MeshBasicMaterial).dispose();
        }
      });
    };
  }, [gl, scene, invalidate, dark]);
  return null;
}

/** Follows the `dark` class that `ThemeSync` puts on <html>: Dream is dark, Wake is light. */
export function useDarkTheme(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const observer = new MutationObserver(onChange);
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
      return () => observer.disconnect();
    },
    () => document.documentElement.classList.contains('dark'),
  );
}

/** The page colours, for the canvas background (same values as `index.css`). */
export const PAPER = '#ecebe6';
export const NIGHT = '#0c0c1c';
export const INK = '#121212';
