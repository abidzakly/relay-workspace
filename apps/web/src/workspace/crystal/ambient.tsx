import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  NormalBlending,
  RepeatWrapping,
  SRGBColorSpace,
  ShaderMaterial,
  type Mesh,
  type Points,
  type Sprite,
  type Texture,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import type { QualityTier } from '../environment/quality';
import { INK_UNIFORMS } from './ink/InkBackdrop';
import { INK_EDGE } from './ink/shaders';

/**
 * What goes on around the crystals, so the world is never a still life: a ring of small type orbiting the core, motes of light drifting up, and a little pixel crystal wandering
 * along the edge. All of it stops under reduced motion.
 */

const SANS = "'Inter Tight Variable', 'Helvetica Neue', Helvetica, Arial, sans-serif";

/** A strip of text drawn once into a repeating texture. */
function typeStrip(
  text: string,
  opts: {
    height: number;
    weight: number;
    colour: string;
    spacing?: number;
    gap: string;
    paper?: string;
  },
) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  const font = `${opts.weight} ${opts.height}px ${SANS}`;
  g.font = font;
  const unit = `${text}${opts.gap}`;
  const w = Math.ceil(g.measureText(unit).width + (opts.spacing ?? 0) * unit.length);
  // Power-of-two-ish width keeps repeat wrapping happy on every GPU.
  c.width = Math.min(8192, w);
  c.height = Math.ceil(opts.height * 1.25);
  g.font = font;
  g.fillStyle = opts.colour;
  g.textBaseline = 'middle';
  if (opts.spacing && 'letterSpacing' in g)
    (g as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${opts.spacing}px`;
  g.fillText(unit, 0, c.height / 2);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = RepeatWrapping;
  t.anisotropy = 4;
  return { texture: t, aspect: c.width / c.height };
}

/** Waits for the web font, so the canvas is not drawn in the fallback face. */
function useFontsReady(): boolean {
  const [ready, setReady] = useState(() => document.fonts?.status === 'loaded');
  useEffect(() => {
    if (ready) return;
    let live = true;
    void document.fonts?.ready.then(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, [ready]);
  return ready;
}

/**
 * A band of small type on a tilted orbit round the core: it passes in front of the glass and behind it, where the
 * glass bends it. Open-ended cylinder, both sides drawn, so the back half reads too (mirrored, as through glass).
 */
export function OrbitRing({
  text,
  radius,
  centre,
  dark,
  animate,
}: {
  text: string;
  radius: number;
  centre: [number, number, number];
  dark: boolean;
  animate: boolean;
}) {
  const fonts = useFontsReady();
  const strip = useMemo(
    () =>
      typeStrip(text.toUpperCase(), {
        height: 64,
        weight: 500,
        colour: dark ? '#d9d4ff' : '#2a2a30',
        gap: '   ✦   ',
        spacing: 6,
      }),
    [text, dark, fonts],
  );
  useEffect(() => () => strip.texture.dispose(), [strip]);
  const band = 0.2;
  const around = Math.PI * 2 * radius;
  strip.texture.repeat.set(Math.max(1, Math.round(around / (band * strip.aspect))), 1);
  const ring = useRef<Mesh>(null);
  const inked = useMemo(() => inkAware(), []);
  inked.paper.value.set(dark ? '#1b1830' : '#f1eee8');
  useFrame((_, dt) => {
    if (animate && ring.current) ring.current.rotation.y -= Math.min(dt, 0.1) * 0.09;
  });
  return (
    <group position={centre} rotation={[0.32, 0, -0.18]}>
      <mesh ref={ring}>
        <cylinderGeometry args={[radius, radius, band, 128, 1, true]} />
        <meshBasicMaterial
          map={strip.texture}
          alphaTest={0.4}
          side={DoubleSide}
          toneMapped={false}
          onBeforeCompile={inked.patch}
        />
      </mesh>
    </group>
  );
}

/**
 * Patches a material so its colour turns to `paper` wherever the ink lies under it on screen: type over the ink reads
 * inverted, as on a page where the ink has run under the letters.
 */
function inkAware() {
  const paper = { value: new Color() };
  const patch = (shader: WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uInk = INK_UNIFORMS.uInk;
    shader.uniforms.uInkOn = INK_UNIFORMS.uInkOn;
    shader.uniforms.uInkTime = INK_UNIFORMS.uInkTime;
    shader.uniforms.uInkPaper = paper;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vInkClip;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvInkClip = gl_Position;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec4 vInkClip;
uniform sampler2D uInk;
uniform float uInkOn;
uniform float uInkTime;
uniform vec3 uInkPaper;
${INK_EDGE}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
if (uInkOn > 0.5) {
  vec2 inkUv = vInkClip.xy / vInkClip.w * 0.5 + 0.5;
  diffuseColor.rgb = mix(diffuseColor.rgb, uInkPaper, inkFill(uInk, inkUv, uInkTime));
}`,
      );
  };
  return { paper, patch };
}

const MOTES: Record<QualityTier, number> = { high: 180, medium: 90, low: 0 };

/**
 * Motes of light: tiny soft points rising slowly through the room on wavering paths and fading at the top, as dust
 * does in a sunbeam. One draw. At night they are violet sparks.
 */
export function Motes({
  quality,
  dark,
  animate,
}: {
  quality: QualityTier;
  dark: boolean;
  animate: boolean;
}) {
  const count = MOTES[quality];
  const geometry = useMemo(() => {
    const g = new BufferGeometry();
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      seed[i * 4] = (Math.random() * 2 - 1) * 11; // x
      seed[i * 4 + 1] = Math.random(); // phase up the column
      seed[i * 4 + 2] = -6 + Math.random() * 11; // z
      seed[i * 4 + 3] = Math.random(); // size and speed
    }
    g.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('aSeed', new BufferAttribute(seed, 4));
    return g;
  }, [count]);
  const material = useMemo(
    () =>
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: dark ? AdditiveBlending : NormalBlending,
        uniforms: {
          uTime: { value: 0 },
          uColour: { value: new Color(dark ? '#b9a8ff' : '#ffffff') },
          uEdge: { value: new Color(dark ? '#6d5cff' : '#d8cbb8') },
          uScale: { value: 1 },
        },
        vertexShader: /* glsl */ `
          attribute vec4 aSeed;
          uniform float uTime;
          uniform float uScale;
          varying float vFade;
          void main() {
            float speed = 0.05 + aSeed.w * 0.08;
            float h = fract(aSeed.y + uTime * speed / 7.0);
            vec3 p = vec3(aSeed.x, -1.5 + h * 8.5, aSeed.z);
            p.x += sin(uTime * 0.3 + aSeed.y * 40.0) * 0.5;
            p.z += cos(uTime * 0.23 + aSeed.w * 30.0) * 0.4;
            vFade = smoothstep(0.0, 0.15, h) * (1.0 - smoothstep(0.7, 1.0, h));
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = (14.0 + aSeed.w * 22.0) * uScale / -mv.z;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColour;
          uniform vec3 uEdge;
          varying float vFade;
          void main() {
            float d = length(gl_PointCoord - 0.5) * 2.0;
            float core = 1.0 - smoothstep(0.0, 0.35, d);
            float halo = 1.0 - smoothstep(0.2, 1.0, d);
            vec3 col = mix(uEdge, uColour, core);
            gl_FragColor = vec4(col, (core * 0.9 + halo * 0.35) * vFade);
          }
        `,
      }),
    [dark],
  );
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const points = useRef<Points>(null);
  const time = useRef(Math.random() * 100);
  useFrame(({ gl }, dt) => {
    if (animate) time.current += Math.min(dt, 0.1);
    material.uniforms.uTime!.value = time.current;
    material.uniforms.uScale!.value = gl.getPixelRatio() * 2.5;
  });
  if (!count) return null;
  return <points ref={points} geometry={geometry} material={material} frustumCulled={false} />;
}

/**
 * The little pixel crystal: wanders a slow figure-eight round the edge of the scene, bobbing, now and then flipping
 * to face its way. A playful counterpoint to the glass.
 */
export function PixelSprite({ texture, animate }: { texture: Texture; animate: boolean }) {
  const sprite = useRef<Sprite>(null);
  const t = useRef(4);
  useFrame((_, dt) => {
    const s = sprite.current;
    if (!s) return;
    if (animate) t.current += Math.min(dt, 0.1);
    const k = t.current * 0.07;
    s.position.set(
      Math.sin(k) * 6.5,
      3.4 + Math.sin(k * 2) * 0.8 + Math.sin(t.current * 1.6) * 0.08,
      -1.5 + Math.cos(k) * 2.5,
    );
    const dir = Math.cos(k) >= 0 ? 1 : -1;
    s.scale.set(0.62 * dir, 0.62, 1);
  });
  return (
    <sprite ref={sprite}>
      <spriteMaterial map={texture} transparent toneMapped={false} depthWrite={false} />
    </sprite>
  );
}

/**
 * A crystal's name, small and quiet under it: uppercase, spaced, ink at a little over half strength. Faces the camera.
 */
export function Label({ text, dark, y }: { text: string; dark: boolean; y: number }) {
  const fonts = useFontsReady();
  const strip = useMemo(
    () =>
      typeStrip(text.toUpperCase(), {
        height: 56,
        weight: 600,
        colour: dark ? 'rgba(233,230,255,0.7)' : 'rgba(18,18,18,0.6)',
        gap: '',
        spacing: 7,
      }),
    [text, dark, fonts],
  );
  useEffect(() => () => strip.texture.dispose(), [strip]);
  const h = 0.15;
  return (
    <sprite position={[0, y, 0]} scale={[h * strip.aspect, h, 1]}>
      <spriteMaterial map={strip.texture} transparent depthWrite={false} toneMapped={false} />
    </sprite>
  );
}
