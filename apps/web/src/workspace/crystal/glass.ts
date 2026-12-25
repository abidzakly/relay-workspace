import { Color, MeshPhysicalMaterial, type WebGLProgramParametersWithUniforms } from 'three';
import type { QualityTier } from '../environment/quality';

/**
 * The crystal surface: clear ice. Real transmission (three's physical material), so the glass bends and splits
 * whatever is behind it — the giant type, the other crystals, the paper — with rainbow dispersion at the edges, a
 * faint thin-film sheen and a pale blue body where it is thick. One small patch on top: a few frosted patches towards
 * the rims (rougher there), so it reads as ice rather than plastic, and a strain value that frosts the whole crystal
 * while it is held down and cracking.
 */
export interface GlassOptions {
  quality: QualityTier;
  dark: boolean;
  /** A fresh fracture face: clear but a touch rough, with a faint frost, like freshly broken ice. */
  frost?: boolean;
  /** A broken-off piece's outer skin: clearer than the whole rock (a piece is all rim, the rim frost would cloud it). */
  shard?: boolean;
  /** World size of the crystal, for the glass thickness. */
  scale?: number;
}

export type GlassMaterial = MeshPhysicalMaterial & {
  uniforms: { uStrain: { value: number }; uFrostK: { value: number } };
};

const DISPERSION: Record<QualityTier, number> = { high: 1.2, medium: 0.7, low: 0 };

export function glassMaterial({
  quality,
  dark,
  frost = false,
  shard = false,
  scale = 1,
}: GlassOptions): GlassMaterial {
  const material = new MeshPhysicalMaterial({
    color: new Color(frost ? '#f7f9fb' : '#ffffff'),
    roughness: frost ? 0.14 : 0.035,
    metalness: 0,
    transmission: 1,
    thickness: (frost || shard ? 0.28 : 0.4) * Math.min(scale, 1.2),
    ior: frost ? 1.45 : shard ? 1.42 : 1.3,
    dispersion: frost ? DISPERSION[quality] * 0.5 : DISPERSION[quality],
    iridescence: frost ? 0 : dark ? 0.35 : 0.18,
    iridescenceIOR: 1.3,
    iridescenceThicknessRange: [220, 640],
    attenuationColor: new Color(dark ? '#b8b2ff' : '#e6eef2'),
    attenuationDistance: dark ? 2.4 : 6,
    specularIntensity: 1,
    clearcoat: frost ? 0.3 : 0.6,
    clearcoatRoughness: 0.05,
    envMapIntensity: (dark ? 0.9 : 1.15) * (shard || frost ? 1.5 : 1),
    emissive: new Color(0, 0, 0),
  }) as GlassMaterial;

  const uniforms = { uStrain: { value: 0 }, uFrostK: { value: frost ? 0.35 : shard ? 0 : 1 } };
  material.uniforms = uniforms;
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uStrain = uniforms.uStrain;
    shader.uniforms.uFrostK = uniforms.uFrostK;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vIceP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvIceP = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vIceP;
uniform float uStrain;
uniform float uFrostK;
float iceHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float iceNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(iceHash(i), iceHash(i + vec3(1, 0, 0)), f.x), mix(iceHash(i + vec3(0, 1, 0)), iceHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(iceHash(i + vec3(0, 0, 1)), iceHash(i + vec3(1, 0, 1)), f.x), mix(iceHash(i + vec3(0, 1, 1)), iceHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  // Frosted patches, mostly towards the rims; the faces turned to the viewer stay clear.
  float rim = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
  float patchy = smoothstep(0.45, 0.75, iceNoise(vIceP * 3.2) * 0.7 + iceNoise(vIceP * 9.0) * 0.3);
  float frosted = clamp((patchy * (0.3 + rim) + pow(rim, 3.0) * 0.6) * uFrostK, 0.0, 1.0);
  roughnessFactor = clamp(max(roughnessFactor, frosted * 0.45) + uStrain * 0.4, 0.0, 1.0);
}`,
      );
  };
  // Keep one program per variant, not per crystal.
  material.customProgramCacheKey = () => `relay-ice-${frost ? 'frost' : 'clear'}`;
  // (uFrostK is a uniform, so the shard skin shares the clear program.)
  return material;
}
