/* The fluid passes (stable fluids) and the ink's look. GLSL ES 1 style; three compiles it for WebGL2. */

export const BASE_VERTEX = /* glsl */ `
precision highp float;
uniform vec2 texelSize;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
void main() {
  vUv = uv;
  vL = uv - vec2(texelSize.x, 0.0);
  vR = uv + vec2(texelSize.x, 0.0);
  vT = uv + vec2(0.0, texelSize.y);
  vB = uv - vec2(0.0, texelSize.y);
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** Adds a soft round drop of `color` at `point`. */
export const SPLAT = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTarget;
uniform float aspectRatio;
uniform vec3 color;
uniform vec2 point;
uniform float radius;
void main() {
  vec2 p = vUv - point;
  p.x *= aspectRatio;
  vec3 splat = exp(-dot(p, p) / radius) * color;
  vec3 base = texture2D(uTarget, vUv).xyz;
  gl_FragColor = vec4(base + splat, 1.0);
}`;

/** Carries a quantity along the velocity, fading it per channel. */
export const ADVECT = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uVelocity;
uniform sampler2D uSource;
uniform vec2 texelSize;
uniform float dt;
uniform vec3 fade;
uniform vec3 drain;
void main() {
  vec2 coord = vUv - dt * texture2D(uVelocity, vUv).xy * texelSize;
  vec3 src = texture2D(uSource, coord).xyz;
  // Fade, and drain a fixed amount (ink only): a blob shrinks inward rather than fading in place. Velocity can be
  // negative, so it is only scaled.
  vec3 v = src * fade;
  if (drain.x > 0.0) {
    // Ink never piles up past a full drop: the blobs stay flat, like ink soaking into paper.
    v.xy = min(max(v.xy - drain.xy, 0.0), vec2(1.3));
  }
  gl_FragColor = vec4(v, 1.0);
}`;

export const CURL = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
uniform sampler2D uVelocity;
void main() {
  float L = texture2D(uVelocity, vL).y;
  float R = texture2D(uVelocity, vR).y;
  float T = texture2D(uVelocity, vT).x;
  float B = texture2D(uVelocity, vB).x;
  gl_FragColor = vec4(0.5 * (R - L - T + B), 0.0, 0.0, 1.0);
}`;

/** Puts the swirl back that the grid loses: the ink curls at its edges. */
export const VORTICITY = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
uniform sampler2D uVelocity;
uniform sampler2D uCurl;
uniform float curl;
uniform float dt;
void main() {
  float L = texture2D(uCurl, vL).x;
  float R = texture2D(uCurl, vR).x;
  float T = texture2D(uCurl, vT).x;
  float B = texture2D(uCurl, vB).x;
  float C = texture2D(uCurl, vUv).x;
  vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
  force /= length(force) + 0.0001;
  force *= curl * C;
  force.y *= -1.0;
  vec2 velocity = texture2D(uVelocity, vUv).xy + force * dt;
  gl_FragColor = vec4(clamp(velocity, -1000.0, 1000.0), 0.0, 1.0);
}`;

export const DIVERGENCE = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
uniform sampler2D uVelocity;
void main() {
  float L = texture2D(uVelocity, vL).x;
  float R = texture2D(uVelocity, vR).x;
  float T = texture2D(uVelocity, vT).y;
  float B = texture2D(uVelocity, vB).y;
  vec2 C = texture2D(uVelocity, vUv).xy;
  if (vL.x < 0.0) { L = -C.x; }
  if (vR.x > 1.0) { R = -C.x; }
  if (vT.y > 1.0) { T = -C.y; }
  if (vB.y < 0.0) { B = -C.y; }
  gl_FragColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
}`;

export const PRESSURE = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
uniform sampler2D uPressure;
uniform sampler2D uDivergence;
void main() {
  float L = texture2D(uPressure, vL).x;
  float R = texture2D(uPressure, vR).x;
  float T = texture2D(uPressure, vT).x;
  float B = texture2D(uPressure, vB).x;
  float divergence = texture2D(uDivergence, vUv).x;
  gl_FragColor = vec4((L + R + B + T - divergence) * 0.25, 0.0, 0.0, 1.0);
}`;

export const GRADIENT_SUBTRACT = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
uniform sampler2D uPressure;
uniform sampler2D uVelocity;
void main() {
  float L = texture2D(uPressure, vL).x;
  float R = texture2D(uPressure, vR).x;
  float T = texture2D(uPressure, vT).x;
  float B = texture2D(uPressure, vB).x;
  vec2 velocity = texture2D(uVelocity, vUv).xy - vec2(R - L, T - B);
  gl_FragColor = vec4(velocity, 0.0, 1.0);
}`;

/* ───────── the look ───────── */

/** Shared by the backdrop and anything that inverts inside the ink (the ring's type). */
export const INK_EDGE = /* glsl */ `
float inkHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float inkNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(inkHash(i), inkHash(i + vec2(1.0, 0.0)), f.x),
             mix(inkHash(i + vec2(0.0, 1.0)), inkHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
/** How much of this point is inside the ink: a smooth round contour, softer where the ink is fresh. */
float inkFill(sampler2D ink, vec2 uv, float time) {
  vec4 d = texture2D(ink, uv);
  float g = clamp(d.g, 0.0, 1.0);
  return smoothstep(0.12 - 0.08 * g, 0.15 + 0.1 * g, d.r);
}`;

export const BACKDROP_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/**
 * The paper with the ink on it: the room's colour, the ink's flat fill (lighter where it is fresh), a white glow just
 * outside its edge, and square specks of light scattered round the rim.
 */
export const BACKDROP_FRAGMENT = /* glsl */ `
uniform sampler2D uInk;
uniform vec3 uPaper;
uniform vec3 uInkDense;
uniform vec3 uInkColor;
uniform vec3 uInkFresh;
uniform vec3 uHalo;
uniform vec3 uHaloTint;
uniform vec2 uRes;
uniform float uTime;
uniform float uOn;
varying vec2 vUv;
${INK_EDGE}
void main() {
  vec3 col = uPaper;
  if (uOn > 0.5) {
    vec4 d = texture2D(uInk, vUv);
    float g = clamp(d.g, 0.0, 1.0);
    float fill = inkFill(uInk, vUv, uTime);
    // The glow: a smooth white band just outside the edge, tinted violet right against the ink.
    float outside = 1.0 - fill;
    float halo = (smoothstep(0.02, 0.1, d.r) + smoothstep(0.004, 0.04, d.r) * 0.5) * outside;
    float tint = smoothstep(0.09, 0.12, d.r) * outside;
    // Specks: screen-space cells of 3 px round the rim, a few lit at a time, flickering; only while there is ink.
    vec2 cell = floor(vUv * uRes / 3.0);
    float lit = step(0.93, inkHash(cell + floor(uTime * 9.0) * 7.31));
    float rim = smoothstep(0.012, 0.04, d.r) * (1.0 - smoothstep(0.1, 0.14, d.r));
    float speck = lit * rim;
    // The ink: darker where it pools, the fresh front lit and lighter; fine static grain, like risograph.
    vec3 ink = mix(uInkColor, uInkDense, smoothstep(0.5, 1.4, d.r));
    ink = mix(ink, uInkFresh, g * 0.85) + uInkFresh * g * 0.2;
    ink += (inkHash(floor(vUv * uRes)) - 0.5) * 0.06;
    col = mix(col, uHalo, clamp(halo, 0.0, 1.0));
    col = mix(col, uHaloTint, tint * 0.5);
    col = mix(col, ink, fill);
    col = mix(col, uHalo, speck);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;
