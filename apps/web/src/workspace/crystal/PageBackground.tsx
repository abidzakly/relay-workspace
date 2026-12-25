import { useEffect } from 'react';
import { useThree } from '@react-three/fiber';
import { Color, Fog } from 'three';

/**
 * The page behind the crystals: Paper in Wake, Night in Dream. The glass refracts it. A long fog in the same colour
 * lets the far crystals sink softly into the page, which gives the world its depth.
 */
export function PageBackground({ color, fog = true }: { color: string; fog?: boolean }) {
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    scene.background = new Color(color);
    scene.fog = fog ? new Fog(color, 20, 46) : null;
    invalidate();
    return () => {
      scene.fog = null;
    };
  }, [scene, color, fog, invalidate]);
  return null;
}
