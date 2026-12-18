/** GLSL sources shared by the field engine and the display materials. */

export const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy * 2.0, 0.0, 1.0);
}`;

/**
 * Density splat: one point sprite per unit, kernel evaluated per pixel,
 * accumulated with ONE/ONE blending into a float target.
 * Identical to densityCPU: K(d) = strength·(1 − (d/h)²)², d = |pixel centre − point|.
 */
export const SPLAT_VERT = /* glsl */ `
uniform vec3 uAxisA;
uniform vec3 uAxisB;
uniform vec3 uDomain;     // cx, cy, half
uniform float uRes;
uniform float uH;          // kernel radius in pixels
attribute float aMask;
varying vec2 vCenter;
void main() {
  float a = dot(position, uAxisA);
  float b = dot(position, uAxisB);
  vec2 p = vec2((a - uDomain.x) / (2.0 * uDomain.z) + 0.5, (b - uDomain.y) / (2.0 * uDomain.z) + 0.5);
  vCenter = p * uRes;
  gl_Position = aMask > 0.5 ? vec4(p * 2.0 - 1.0, 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
  gl_PointSize = 2.0 * ceil(uH) + 2.0;
}`;

export const SPLAT_FRAG = /* glsl */ `
uniform float uH;
uniform float uStrength;
varying vec2 vCenter;
void main() {
  float d = distance(gl_FragCoord.xy, vCenter);
  if (d >= uH) discard;
  float q = 1.0 - (d * d) / (uH * uH);
  gl_FragColor = vec4(uStrength * q * q, 0.0, 0.0, 1.0);
}`;

/** Recurrence cell rule; identical to recurrenceMath.cell. */
export const RECURRENCE_CHUNK = /* glsl */ `
uniform sampler2D tData;   // r = S, g = prev
uniform int uDataWidth;
uniform float uCount;
uniform int uRelation;     // 0 full, 1 previous, 2 interval, 3 ngram
uniform vec2 uInterval;
uniform int uNgram;
vec2 unitData(float i) {
  int ii = int(i);
  return texelFetch(tData, ivec2(ii % uDataWidth, ii / uDataWidth), 0).rg;
}
float recCell(float i, float j) {
  if (i < 0.0 || j < 0.0 || i >= uCount || j >= uCount) return 0.0;
  vec2 di = unitData(i);
  vec2 dj = unitData(j);
  if (uRelation == 0) return di.r == dj.r ? 1.0 : 0.0;
  if (uRelation == 1) return (di.g == j || dj.g == i) ? 1.0 : 0.0;
  if (uRelation == 2) {
    float d = abs(i - j);
    return (di.r == dj.r && d >= uInterval.x && d <= uInterval.y) ? 1.0 : 0.0;
  }
  if (i + float(uNgram) > uCount || j + float(uNgram) > uCount) return 0.0;
  for (int k = 0; k < 8; k++) {
    if (k >= uNgram) break;
    if (unitData(i + float(k)).r != unitData(j + float(k)).r) return 0.0;
  }
  return 1.0;
}
// Mean over a block of c×c cells starting at (bi, bj), sampled k×k (all cells when k ≥ c).
float recBlock(float bi, float bj, float c) {
  if (c <= 1.0) return recCell(floor(bi + 0.5 * c), floor(bj + 0.5 * c));
  float k = min(16.0, ceil(c));
  float sum = 0.0;
  for (int a = 0; a < 16; a++) {
    if (float(a) >= k) break;
    for (int b = 0; b < 16; b++) {
      if (float(b) >= k) break;
      sum += recCell(floor(bi + (float(a) + 0.5) / k * c), floor(bj + (float(b) + 0.5) / k * c));
    }
  }
  return sum / (k * k);
}`;

/** Recurrence into a res×res target: pixel x covers cells [i0 + x·c, i0 + (x+1)·c). */
export const RECURRENCE_RT_FRAG = /* glsl */ `
${RECURRENCE_CHUNK}
uniform vec3 uWindow;  // i0, j0, span
uniform float uRes;
void main() {
  float c = uWindow.z / uRes;
  vec2 px = floor(gl_FragCoord.xy);
  gl_FragColor = vec4(recBlock(uWindow.x + px.x * c, uWindow.y + px.y * c, c), 0.0, 0.0, 1.0);
}`;

/** Max reduction: each output texel = max of a 2×2 input block. */
export const REDUCE_FRAG = /* glsl */ `
uniform sampler2D tIn;
uniform ivec2 uInSize;
void main() {
  ivec2 o = ivec2(floor(gl_FragCoord.xy)) * 2;
  float m = 0.0;
  for (int dy = 0; dy < 2; dy++) for (int dx = 0; dx < 2; dx++) {
    ivec2 p = o + ivec2(dx, dy);
    if (p.x < uInSize.x && p.y < uInSize.y) m = max(m, texelFetch(tIn, p, 0).r);
  }
  gl_FragColor = vec4(m, 0.0, 0.0, 1.0);
}`;

/** Tone mapping; identical to fieldMath.toneValue. */
export const TONE_FRAG = /* glsl */ `
uniform sampler2D tRaw;
uniform sampler2D tMax;
uniform int uAuto;
uniform int uLog;
uniform float uReference;
uniform float uExposure;
uniform float uContrast;
uniform float uThreshold;
void main() {
  float raw = texelFetch(tRaw, ivec2(floor(gl_FragCoord.xy)), 0).r;
  float ref = uAuto == 1 ? texelFetch(tMax, ivec2(0), 0).r : uReference;
  float v = 0.0;
  if (ref > 0.0) v = uLog == 1 ? log(1.0 + max(raw, 0.0)) / log(1.0 + ref) : raw / ref;
  v *= exp2(uExposure);
  v = clamp((v - 0.5) * uContrast + 0.5, 0.0, 1.0);
  if (v < uThreshold) v = 0.0;
  gl_FragColor = vec4(v, 0.0, 0.0, 1.0);
}`;

/** Separable Gaussian blur (one direction per pass). */
export const BLUR_FRAG = /* glsl */ `
uniform sampler2D tIn;
uniform vec2 uDir;
uniform float uSigma;
uniform ivec2 uSize;
void main() {
  ivec2 p = ivec2(floor(gl_FragCoord.xy));
  if (uSigma < 0.01) { gl_FragColor = texelFetch(tIn, p, 0); return; }
  int r = int(min(48.0, ceil(3.0 * uSigma)));
  float sum = 0.0, wsum = 0.0;
  for (int k = -48; k <= 48; k++) {
    if (k < -r || k > r) continue;
    ivec2 q = clamp(p + ivec2(uDir) * k, ivec2(0), uSize - 1);
    float w = exp(-0.5 * float(k * k) / (uSigma * uSigma));
    sum += w * texelFetch(tIn, q, 0).r;
    wsum += w;
  }
  gl_FragColor = vec4(sum / wsum, 0.0, 0.0, 1.0);
}`;
