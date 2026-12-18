import * as THREE from 'three';
import { MAX_CREASES } from './crease';

/**
 * Surface deformation shared by the lit material and the shadow-depth
 * materials (so shadows match the displayed surface exactly).
 *
 * The mesh is a flat, finely subdivided square in its local XY plane
 * (side uSize, centred). uv = p.xy / uSize + ½.
 *
 *  relief       z = uHeight · uProgress · h(uv)      h = smoothed field (inverted if requested)
 *               normal = normalize(−∂z/∂x, −∂z/∂y, 1) from central differences of h
 *  crease       rigid accordion fold across creases perpendicular to the
 *               fold direction (see crease.ts: foldPoint); angles × uProgress
 *  perforation  flat; fragments inside holes are discarded (visual mask, not a mesh)
 */
export const SURFACE_UNIFORMS = () => ({
  uSurfMode: { value: 0 },
  tField: { value: null as THREE.Texture | null },
  uSize: { value: 100 },
  uHeight: { value: 20 },
  uProgress: { value: 1 },
  uInvert: { value: 0 },
  uTexel: { value: 1 / 512 },
  uOffsetZ: { value: 0 },
  uCreaseCount: { value: 0 },
  uCreasePos: { value: new Float32Array(MAX_CREASES) },
  uCreaseAng: { value: new Float32Array(MAX_CREASES) },
  uFoldDir: { value: 0 },
  uPerfStyle: { value: 0 },
  uPerfThreshold: { value: 0.35 },
  uHoleScale: { value: 0.025 },
  uEdge: { value: 0.5 },
});

export type SurfaceUniforms = ReturnType<typeof SURFACE_UNIFORMS>;

const VERT_PARS = /* glsl */ `
uniform int uSurfMode;
uniform sampler2D tField;
uniform float uSize;
uniform float uHeight;
uniform float uProgress;
uniform int uInvert;
uniform float uTexel;
uniform float uOffsetZ;
uniform int uCreaseCount;
uniform float uCreasePos[${MAX_CREASES}];
uniform float uCreaseAng[${MAX_CREASES}];
uniform float uFoldDir;
varying vec2 vSurfUv;
float surfH(vec2 uv) {
  float h = textureLod(tField, clamp(uv, 0.0, 1.0), 0.0).r;
  return uInvert == 1 ? 1.0 - h : h;
}
vec3 surfDeform(vec3 p, inout vec3 n) {
  vec2 uv = p.xy / uSize + 0.5;
  if (uSurfMode == 0) {
    float k = uHeight * uProgress;
    float e = uTexel;
    float dx = (surfH(uv + vec2(e, 0.0)) - surfH(uv - vec2(e, 0.0))) * k / (2.0 * e * uSize);
    float dy = (surfH(uv + vec2(0.0, e)) - surfH(uv - vec2(0.0, e))) * k / (2.0 * e * uSize);
    n = normalize(vec3(-dx, -dy, 1.0));
    return vec3(p.xy, k * surfH(uv));
  }
  if (uSurfMode == 1) {
    vec2 dir = vec2(cos(uFoldDir), sin(uFoldDir));
    vec2 perp = vec2(-dir.y, dir.x);
    float ext = abs(dir.x) + abs(dir.y);          // extent of the square along dir
    float L = uSize * ext;
    float u = dot(p.xy, dir) / L + 0.5;
    float w = dot(p.xy, perp);
    float x = 0.0, z = 0.0, a = 0.0, last = 0.0;
    for (int k = 0; k < ${MAX_CREASES}; k++) {
      if (k >= uCreaseCount) break;
      float c = uCreasePos[k];
      if (c > u) break;
      x += (c - last) * cos(a);
      z += (c - last) * sin(a);
      a += radians(uCreaseAng[k]) * uProgress;
      last = c;
    }
    x += (u - last) * cos(a);
    z += (u - last) * sin(a);
    n = normalize(vec3(dir * -sin(a), cos(a)));
    return vec3(dir * (x - 0.5) * L + perp * w, z * L);
  }
  n = vec3(0.0, 0.0, 1.0);
  return vec3(p.xy, p.z + uOffsetZ);
}`;

const FRAG_PARS = /* glsl */ `
uniform int uSurfMode;
uniform sampler2D tField;
uniform float uProgress;
uniform int uInvert;
uniform int uPerfStyle;
uniform float uPerfThreshold;
uniform float uHoleScale;
uniform float uEdge;
varying vec2 vSurfUv;
// Perforation: returns edge factor (0 inside material, 1 on the cut rim); discards holes.
float surfPerforate() {
  if (uSurfMode != 2) return 0.0;
  vec2 uv = vSurfUv;
  if (uPerfStyle == 0) {
    float v = texture2D(tField, uv).r;
    float s = uInvert == 1 ? 1.0 - v : v;
    float thr = mix(1.0001, uPerfThreshold, uProgress);   // progress 0: nothing removed
    if (s >= thr) discard;
    float px = abs(s - thr) / max(fwidth(s), 1e-6);
    return 1.0 - smoothstep(0.0, 2.0, px);
  }
  float cell = max(uHoleScale, 1e-4);
  vec2 id = floor(uv / cell);
  vec2 centre = (id + 0.5) * cell;
  float vc = texture2D(tField, centre).r;
  float s = uInvert == 1 ? 1.0 - vc : vc;
  if (s < uPerfThreshold) return 0.0;
  float r = 0.5 * cell * sqrt(s) * uProgress;          // hole area ∝ value
  float d = length(uv - centre);
  if (d < r) discard;
  float px = (d - r) / max(fwidth(d), 1e-6);
  return 1.0 - smoothstep(0.0, 2.0, px);
}`;

/**
 * Attach the deformation to a material (lit, depth or distance).
 * The material shares the given uniform objects, so one update drives all.
 */
export function applySurfaceShader<T extends THREE.Material>(mat: T, uniforms: SurfaceUniforms, lit: boolean): T {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    let v = shader.vertexShader.replace('#include <common>', `#include <common>\n${VERT_PARS}`);
    // normal (lit materials only; depth materials may include this chunk under an #ifdef)
    v = v.replace('#include <beginnormal_vertex>', 'vec3 surfN = vec3(0.0, 0.0, 1.0);\nsurfDeform(position, surfN);\nvec3 objectNormal = surfN;\n#ifdef USE_TANGENT\nvec3 objectTangent = vec3(tangent.xyz);\n#endif');
    v = v.replace('#include <begin_vertex>', 'vec3 surfNv = vec3(0.0, 0.0, 1.0);\nvec3 transformed = surfDeform(position, surfNv);\nvSurfUv = position.xy / uSize + 0.5;');
    shader.vertexShader = v;
    let f = shader.fragmentShader.replace('#include <common>', `#include <common>\n${FRAG_PARS}`);
    f = f.replace(/void main\(\) \{/, 'void main() {\n  float surfEdge = surfPerforate();');
    if (lit) f = f.replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb *= 1.0 - uEdge * surfEdge;');
    shader.fragmentShader = f;
  };
  mat.customProgramCacheKey = () => `surface-${lit ? 'lit' : 'depth'}-${mat.type}`;
  return mat;
}

export const MATERIAL_PRESETS: Record<'matte' | 'satin' | 'gloss', { roughness: number; metalness: number }> = {
  matte: { roughness: 1, metalness: 0 },
  satin: { roughness: 0.55, metalness: 0 },
  gloss: { roughness: 0.22, metalness: 0.1 },
};

/** A deformable sheet: lit mesh + matching shadow materials. */
export function createSurfaceMesh(uniforms: SurfaceUniforms, segments: number): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(1, 1, segments, segments);
  const mat = applySurfaceShader(new THREE.MeshStandardMaterial({ color: 0xd8d8d8, roughness: 1, metalness: 0, side: THREE.DoubleSide }), uniforms, true);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.customDepthMaterial = applySurfaceShader(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }), uniforms, false);
  mesh.customDistanceMaterial = applySurfaceShader(new THREE.MeshDistanceMaterial({ side: THREE.DoubleSide }), uniforms, false);
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Plane geometry of unit size scaled to `size` in the vertex data (uv frame = local XY). */
export function setSurfaceGeometry(mesh: THREE.Mesh, size: number, segments: number): void {
  const key = `${size}|${segments}`;
  if (mesh.userData.geoKey === key) return;
  mesh.userData.geoKey = key;
  mesh.geometry.dispose();
  mesh.geometry = new THREE.PlaneGeometry(size, size, segments, segments);
}
