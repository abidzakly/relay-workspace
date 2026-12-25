import {
  HalfFloatType,
  LinearFilter,
  Mesh,
  NearestFilter,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type Texture,
  type WebGLRenderer,
} from 'three';
import {
  ADVECT,
  BASE_VERTEX,
  CURL,
  DIVERGENCE,
  GRADIENT_SUBTRACT,
  PRESSURE,
  SPLAT,
  VORTICITY,
} from './shaders';

/**
 * A small stable-fluids simulation on the GPU (Stam's method: advect, add vorticity, project to divergence-free):
 * the pointer stirs it and drops ink into it. The dye texture holds ink in red (how much) and green (how fresh, so
 * the moving edge can read lighter). It all fades within a second of the pointer stopping, and does no work then.
 */
export interface FluidOptions {
  /** Cells on the short side of the velocity grid. */
  sim: number;
  /** Texels on the short side of the ink. */
  dye: number;
}

/**
 * Ink fades by e^(−rate·t) and also loses a fixed amount a second: the second term makes a blob shrink inward at a
 * steady pace and pinch into droplets, instead of fading in place. A thin fresh smear is gone in about 0.3 s, a dense
 * bead in about 0.7 s.
 */
const DYE_FADE = 1.5;
const DYE_DRAIN = 1.3;
const FRESH_FADE = 5;
/** Low, so a thrown blob glides on past the cursor before it settles. */
const VELOCITY_FADE = 2;
const PRESSURE_FADE = 0.8;
const PRESSURE_ITERATIONS = 16;
const CURL_STRENGTH = 5;
/** Pointer travel (screen heights) to fluid velocity: the ink is flung forward. */
const SPLAT_FORCE = 1400;
/** A drop every this much travel (screen heights, about 10 px): slow moves do not pile into a puddle. */
const DROP_EVERY = 0.013;
/** A longer jump gets one extra drop half-way, so a fast flick still reads as a chain of beads. */
const LONG_JUMP = 0.078;
/** Travel per bead in a stroke (screen heights, about 75 px). */
const BEAD = 0.09;
/** Seconds after the last stir before the simulation sleeps. */
const SETTLE_S = 1.2;

class DoubleTarget {
  read: WebGLRenderTarget;
  write: WebGLRenderTarget;
  constructor(w: number, h: number, filter: typeof LinearFilter | typeof NearestFilter) {
    const make = () =>
      new WebGLRenderTarget(w, h, {
        type: HalfFloatType,
        format: RGBAFormat,
        minFilter: filter,
        magFilter: filter,
        depthBuffer: false,
        stencilBuffer: false,
      });
    this.read = make();
    this.write = make();
  }
  swap() {
    [this.read, this.write] = [this.write, this.read];
  }
  dispose() {
    this.read.dispose();
    this.write.dispose();
  }
}

const pass = (fragmentShader: string, uniforms: Record<string, { value: unknown }>) =>
  new ShaderMaterial({
    vertexShader: BASE_VERTEX,
    fragmentShader,
    uniforms: { texelSize: { value: new Vector2() }, ...uniforms },
    depthTest: false,
    depthWrite: false,
  });

export class InkFluid {
  private readonly gl: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: Mesh;
  private velocity!: DoubleTarget;
  private dye!: DoubleTarget;
  private pressure!: DoubleTarget;
  private divergence!: WebGLRenderTarget;
  private curl!: WebGLRenderTarget;
  private simTexel = new Vector2();
  private aspect = 1;
  private readonly splats: { x: number; y: number; dx: number; dy: number }[] = [];
  /** Travel since the last drop. */
  private pending = { dx: 0, dy: 0 };
  /** Travel along the whole stroke (screen heights): sets where the beads swell and the necks thin. */
  private along = 0;
  private idle = Infinity;

  private readonly mSplat = pass(SPLAT, {
    uTarget: { value: null },
    aspectRatio: { value: 1 },
    point: { value: new Vector2() },
    color: { value: new Vector3() },
    radius: { value: 0.002 },
  });
  private readonly mAdvect = pass(ADVECT, {
    uVelocity: { value: null },
    uSource: { value: null },
    dt: { value: 0 },
    fade: { value: new Vector3(1, 1, 1) },
    drain: { value: new Vector3(0, 0, 0) },
  });
  private readonly mCurl = pass(CURL, { uVelocity: { value: null } });
  private readonly mVorticity = pass(VORTICITY, {
    uVelocity: { value: null },
    uCurl: { value: null },
    curl: { value: CURL_STRENGTH },
    dt: { value: 0 },
  });
  private readonly mDivergence = pass(DIVERGENCE, { uVelocity: { value: null } });
  private readonly mPressure = pass(PRESSURE, {
    uPressure: { value: null },
    uDivergence: { value: null },
  });
  private readonly mGradient = pass(GRADIENT_SUBTRACT, {
    uPressure: { value: null },
    uVelocity: { value: null },
  });
  private readonly mClear = pass(
    /* glsl */ `precision highp float; varying vec2 vUv; uniform sampler2D uTexture; uniform float value;
      void main() { gl_FragColor = value * texture2D(uTexture, vUv); }`,
    { uTexture: { value: null }, value: { value: PRESSURE_FADE } },
  );

  constructor(
    gl: WebGLRenderer,
    private readonly options: FluidOptions,
  ) {
    this.gl = gl;
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.mSplat);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.resize(1);
  }

  /** The ink: red = how much, green = how fresh. */
  get texture(): Texture {
    return this.dye.read.texture;
  }

  /** True while there is still ink or motion worth simulating. */
  get awake(): boolean {
    return this.idle < SETTLE_S || this.splats.length > 0;
  }

  /** Rebuilds the grids for a new canvas aspect (width / height). */
  resize(aspect: number) {
    if (this.velocity && Math.abs(aspect - this.aspect) < 0.01) return;
    this.aspect = aspect;
    const size = (n: number) =>
      aspect >= 1 ? [Math.round(n * aspect), n] : [n, Math.round(n / aspect)];
    const [sw, sh] = size(this.options.sim) as [number, number];
    const [dw, dh] = size(this.options.dye) as [number, number];
    this.disposeTargets();
    this.velocity = new DoubleTarget(sw, sh, LinearFilter);
    this.dye = new DoubleTarget(dw, dh, LinearFilter);
    this.pressure = new DoubleTarget(sw, sh, NearestFilter);
    const single = () =>
      new WebGLRenderTarget(sw, sh, {
        type: HalfFloatType,
        format: RGBAFormat,
        minFilter: NearestFilter,
        magFilter: NearestFilter,
        depthBuffer: false,
      });
    this.divergence = single();
    this.curl = single();
    this.simTexel.set(1 / sw, 1 / sh);
  }

  /**
   * Stirs the fluid at (x, y) in 0…1 screen space (y up), moving by (dx, dy) in the same units since the last event.
   */
  stir(x: number, y: number, dx: number, dy: number) {
    // One round drop per stretch of travel, like ink flicked from a pen: a stroke becomes a chain of beads.
    const p = this.pending;
    p.dx += dx;
    p.dy += dy;
    const dist = Math.hypot(p.dx * this.aspect, p.dy);
    if (dist < DROP_EVERY) return;
    if (dist > LONG_JUMP) {
      this.splats.push({ x: x - p.dx / 2, y: y - p.dy / 2, dx: p.dx / 2, dy: p.dy / 2 });
      this.splats.push({ x, y, dx: p.dx / 2, dy: p.dy / 2 });
    } else {
      this.splats.push({ x, y, dx: p.dx, dy: p.dy });
    }
    this.pending = { dx: 0, dy: 0 };
    if (this.splats.length > 32) this.splats.splice(0, this.splats.length - 32);
    this.idle = 0;
  }

  step(dt: number) {
    if (!this.awake) return;
    const h = Math.min(dt, 1 / 30);
    this.idle += dt;
    const prevTarget = this.gl.getRenderTarget();
    const prevAutoClear = this.gl.autoClear;
    this.gl.autoClear = false;

    for (const s of this.splats.splice(0)) this.splat(s);

    this.run(this.mCurl, this.curl, { uVelocity: this.velocity.read.texture });
    this.run(this.mVorticity, this.velocity.write, {
      uVelocity: this.velocity.read.texture,
      uCurl: this.curl.texture,
      dt: h,
    });
    this.velocity.swap();

    this.run(this.mDivergence, this.divergence, { uVelocity: this.velocity.read.texture });
    this.run(this.mClear, this.pressure.write, { uTexture: this.pressure.read.texture });
    this.pressure.swap();
    for (let i = 0; i < PRESSURE_ITERATIONS; i++) {
      this.run(this.mPressure, this.pressure.write, {
        uPressure: this.pressure.read.texture,
        uDivergence: this.divergence.texture,
      });
      this.pressure.swap();
    }
    this.run(this.mGradient, this.velocity.write, {
      uPressure: this.pressure.read.texture,
      uVelocity: this.velocity.read.texture,
    });
    this.velocity.swap();

    const fv = Math.exp(-VELOCITY_FADE * h);
    const fade = this.mAdvect.uniforms.fade!.value as Vector3;
    const drain = this.mAdvect.uniforms.drain!.value as Vector3;
    fade.set(fv, fv, fv);
    drain.set(0, 0, 0);
    this.run(this.mAdvect, this.velocity.write, {
      uVelocity: this.velocity.read.texture,
      uSource: this.velocity.read.texture,
      dt: h,
    });
    this.velocity.swap();

    fade.set(Math.exp(-DYE_FADE * h), Math.exp(-FRESH_FADE * h), 1);
    drain.set(DYE_DRAIN * h, 0, 0);
    this.run(this.mAdvect, this.dye.write, {
      uVelocity: this.velocity.read.texture,
      uSource: this.dye.read.texture,
      dt: h,
    });
    this.dye.swap();

    this.gl.setRenderTarget(prevTarget);
    this.gl.autoClear = prevAutoClear;
  }

  private splat(s: { x: number; y: number; dx: number; dy: number }) {
    const u = this.mSplat.uniforms;
    // A chain of beads: the drops swell and thin along the stroke (one bead every BEAD of travel), so as the ink
    // drains the thin necks part first and the trail pinches into round droplets.
    this.along += Math.hypot(s.dx * this.aspect, s.dy);
    const bead = 0.5 + 0.5 * Math.cos((this.along / BEAD) * Math.PI * 2);
    u.aspectRatio!.value = this.aspect;
    (u.point!.value as Vector2).set(s.x, s.y);
    // Faster strokes drop bigger, wetter beads.
    const speed = Math.min(1, Math.hypot(s.dx * this.aspect, s.dy) * 25);
    const radius = Math.min(0.0016, 0.0007 + speed * 0.0025) * (0.5 + 0.5 * bead);
    // Velocity: a wider push than the drop, so the whole bead is thrown forward and stretches.
    (u.color!.value as Vector3).set(s.dx * SPLAT_FORCE, s.dy * SPLAT_FORCE, 0);
    u.radius!.value = radius * 2.2;
    this.run(this.mSplat, this.velocity.write, { uTarget: this.velocity.read.texture });
    this.velocity.swap();
    // Ink: red how much, green how fresh (the fresh front glows).
    (u.color!.value as Vector3).set((1 + speed * 0.6) * (0.25 + 0.75 * bead), 0.5 + speed * 0.5, 0);
    u.radius!.value = radius;
    this.run(this.mSplat, this.dye.write, { uTarget: this.dye.read.texture });
    this.dye.swap();
  }

  private run(
    material: ShaderMaterial,
    target: WebGLRenderTarget,
    uniforms: Record<string, unknown>,
  ) {
    for (const [k, v] of Object.entries(uniforms)) material.uniforms[k]!.value = v;
    (material.uniforms.texelSize!.value as Vector2).copy(this.simTexel);
    this.quad.material = material;
    this.gl.setRenderTarget(target);
    this.gl.render(this.scene, this.camera);
  }

  private disposeTargets() {
    this.velocity?.dispose();
    this.dye?.dispose();
    this.pressure?.dispose();
    this.divergence?.dispose();
    this.curl?.dispose();
  }

  dispose() {
    this.disposeTargets();
    this.quad.geometry.dispose();
    for (const m of [
      this.mSplat,
      this.mAdvect,
      this.mCurl,
      this.mVorticity,
      this.mDivergence,
      this.mPressure,
      this.mGradient,
      this.mClear,
    ])
      m.dispose();
  }
}
