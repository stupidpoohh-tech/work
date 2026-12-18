import * as THREE from 'three';
import { RECURRENCE_CHUNK } from './glsl';

const PLANE_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/**
 * Field display: density (grey level = normalized value) or contour.
 *
 * Contour levels (v = normalized field, t = threshold):
 *   count mode    Δ = (1 − t) / (count + 1),  levels t + kΔ, k = 1 … count
 *   interval mode Δ = interval,               levels t + kΔ < 1, k ≥ 1
 * A pixel lies on level k when |f − k| (f = (v − t)/Δ) is within half the
 * line width, measured in screen pixels through fwidth(f). The outline of
 * every contour is therefore set only by the data; no noise is added.
 *   continuous: field grey level with the contour lines
 *   discrete:   contour lines only
 */
const FIELD_FRAG = /* glsl */ `
uniform sampler2D tField;
uniform int uMode;        // 0 density, 1 contour
uniform int uInvert;
uniform int uStyle;       // 0 continuous, 1 discrete
uniform float uThreshold;
uniform float uDelta;
uniform float uMaxLevel;
uniform float uWidth;
varying vec2 vUv;
void main() {
  float v = texture2D(tField, vUv).r;
  float g = v;
  if (uMode == 1) {
    float f = (v - uThreshold) / uDelta;
    float k = floor(f + 0.5);
    float px = abs(f - k) / max(fwidth(f), 1e-6);
    float line = 1.0 - smoothstep(uWidth * 0.5 - 0.5, uWidth * 0.5 + 0.5, px);
    if (k < 1.0 || k > uMaxLevel || v < uThreshold) line = 0.0;
    g = uStyle == 0 ? max(v * 0.55, line) : line;
  }
  if (uInvert == 1) g = 1.0 - g;
  gl_FragColor = vec4(vec3(g), 1.0);
}`;

export function createFieldMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: PLANE_VERT,
    fragmentShader: FIELD_FRAG,
    uniforms: {
      tField: { value: null },
      uMode: { value: 0 },
      uInvert: { value: 0 },
      uStyle: { value: 1 },
      uThreshold: { value: 0 },
      uDelta: { value: 0.1 },
      uMaxLevel: { value: 10 },
      uWidth: { value: 1 },
    },
    side: THREE.DoubleSide,
  });
}

/**
 * Recurrence matrix display, evaluated per screen pixel from the encoding
 * texture (no stored matrix). x → i, y → j over the window [i0, i0+span).
 * A pixel covering c×c cells (c from fwidth) shows their mean, sampled
 * k×k with k = min(16, ⌈c⌉): exact when c ≤ 1.
 */
const REC_FRAG = /* glsl */ `
${RECURRENCE_CHUNK}
uniform vec3 uWindow;
uniform int uInvert;
varying vec2 vUv;
void main() {
  vec2 fw = fwidth(vUv);
  float c = max(fw.x, fw.y) * uWindow.z;
  float bi = uWindow.x + (vUv.x - 0.5 * fw.x) * uWindow.z;
  float bj = uWindow.y + (vUv.y - 0.5 * fw.y) * uWindow.z;
  float g = c <= 1.0 ? recCell(floor(uWindow.x + vUv.x * uWindow.z), floor(uWindow.y + vUv.y * uWindow.z)) : recBlock(bi, bj, c);
  if (uInvert == 1) g = 1.0 - g;
  gl_FragColor = vec4(vec3(g), 1.0);
}`;

export function createRecurrenceMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: PLANE_VERT,
    fragmentShader: REC_FRAG,
    uniforms: {
      tData: { value: null },
      uDataWidth: { value: 2048 },
      uCount: { value: 0 },
      uRelation: { value: 0 },
      uInterval: { value: new THREE.Vector2(1, 1e9) },
      uNgram: { value: 2 },
      uWindow: { value: new THREE.Vector3(0, 0, 1) },
      uInvert: { value: 0 },
    },
    side: THREE.DoubleSide,
  });
}
