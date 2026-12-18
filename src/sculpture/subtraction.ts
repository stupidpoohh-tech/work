import { distanceTo, thinMaterial } from './edt';
import { loopArea, marchingSquares, nestLoops } from './contours2d';
import { extrudeShapes } from './extrude';
import { marchingTetrahedra } from './isosurface';
import type { Mesh } from './mesh';
import type { VolumeGrid } from './volume';

/**
 * Material subtraction (Phase 6 §5) — real geometry, not a shader mask.
 *
 * A. Perforated plate (2D field v ∈ [0,1] on a res² grid, plate = the field square)
 *    removal threshold     t' = mix(1 + ε, t, progress)      (progress 0: nothing removed)
 *    region holes          H = { v ≥ t' }  (inverted: v < t')
 *    hole grid             cell c = holeSize · res; per cell with value s ≥ t at its centre a
 *                          round hole of radius ½ c √s · progress
 *    minimum wall w        region: H is eroded by w/2 (distance transform), so two holes are
 *                          ≥ w apart and ≥ w/2 from the rim; grid: radius ≤ ½ c − ½ w
 *    plate                 contours of the solid (marching squares) extruded to thickness T;
 *                          cutting depth d < 1 → blind holes, built as an isosurface of
 *                          min(slab, max(solid, z_floor − z)) on a 3D lattice.
 * B. Subtracted volume (3D density v on the Phase 6 lattice)
 *    block B = data bounds (lattice minus a 2-cell margin), removal region R = { v ≥ t' }
 *    limited to depth d from the top (+z) face:
 *    subtractive   solid = B ∖ R     f = min(b, max(−r, −zone))
 *    additive      solid = B ∩ R     f = min(b, min(r, zone))
 *    b, zone: signed distances (world units); r = (v − t')·h (h: kernel radius) — the zero
 *    set is exact, the scale only affects interpolation near corners.
 * Additive and subtractive use the same field and threshold: material and void swap.
 */
export interface SubtractParams {
  mode: 'subtractive' | 'additive';
  style: 'region' | 'holes';
  threshold: number;
  holeSize: number;
  /** Plate thickness / block depth fraction etc. as fractions of the plate size. */
  thickness: number;
  depth: number;
  progress: number;
  invert: boolean;
  /** Minimum wall, fraction of the plate size. */
  minWall: number;
  enforceWall: boolean;
}

export interface SubtractResult {
  mesh: Mesh;
  thin: { thin: number; solid: number; cellSize: number };
  holes: number;
}

const removalThreshold = (p: SubtractParams) => 1.0001 + (p.threshold - 1.0001) * Math.min(1, Math.max(0, p.progress));

/** v: res×res field (row 0 = bottom, pixel centres), plate centred at origin with side `size`. */
export function perforatedPlate(v: Float32Array, res: number, size: number, p: SubtractParams): SubtractResult {
  const pad = 2, w = res + 2 * pad;
  const px = size / res;
  const wallPx = (p.minWall * size) / px;
  const tp = removalThreshold(p);
  // hole indicator (scalar > 0 inside a hole), pixel units
  const hole = new Float32Array(res * res);
  if (p.style === 'region') {
    const H = new Uint8Array(res * res);
    for (let k = 0; k < H.length; k++) H[k] = (v[k] >= tp) !== p.invert ? 1 : 0;
    if (p.enforceWall && wallPx > 0) {
      // distance from every hole pixel to the nearest material pixel (rim counts as material)
      const mat = new Uint8Array((res + 2) * (res + 2)).fill(1);
      for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) mat[(y + 1) * (res + 2) + x + 1] = H[y * res + x] ? 0 : 1;
      const d = distanceTo(mat, [res + 2, res + 2]);
      for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) hole[y * res + x] = d[(y + 1) * (res + 2) + x + 1] - wallPx / 2 - 0.5;
    } else {
      for (let k = 0; k < H.length; k++) {
        const s = p.invert ? tp - v[k] : v[k] - tp;
        hole[k] = s * res * 0.25;
      }
    }
  } else {
    const c = Math.max(2, p.holeSize * res);
    for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
      const cx = (Math.floor((x + 0.5) / c) + 0.5) * c, cy = (Math.floor((y + 0.5) / c) + 0.5) * c;
      const sx = Math.min(res - 1, Math.max(0, Math.floor(cx))), sy = Math.min(res - 1, Math.max(0, Math.floor(cy)));
      const s0 = v[sy * res + sx];
      const s = p.invert ? 1 - s0 : s0;
      let r = s >= p.threshold ? 0.5 * c * Math.sqrt(s) * Math.min(1, Math.max(0, p.progress)) : -1;
      if (p.enforceWall) r = Math.min(r, 0.5 * c - wallPx / 2);
      hole[y * res + x] = r > 0 ? r - Math.hypot(x + 0.5 - cx, y + 0.5 - cy) : -1;
    }
  }
  // solid scalar on the padded grid: inside the plate and outside the holes (or inside, additive)
  const f = new Float32Array(w * w).fill(-1);
  const solid = new Uint8Array(res * res);
  for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
    const rim = Math.min(x, y, res - 1 - x, res - 1 - y) + 0.5;
    const hv = hole[y * res + x];
    const s = Math.min(rim, p.mode === 'subtractive' ? -hv : hv);
    f[(y + pad) * w + x + pad] = s;
    solid[y * res + x] = s > 0 ? 1 : 0;
  }
  const T = p.thickness * size;
  const origin: [number, number] = [-size / 2 + (0.5 - pad) * px, -size / 2 + (0.5 - pad) * px];
  const loops = marchingSquares({ w, h: w, origin, cell: px, data: f }, 0);
  const holes = loops.filter((l) => loopArea(l) < 0).length;
  const thin = { ...thinMaterial(solid, [res, res], wallPx), cellSize: px };
  if (p.depth >= 0.999 || p.mode === 'additive') return { mesh: extrudeShapes(nestLoops(loops), -T / 2, T / 2), thin, holes };
  // blind holes: isotropic lattice (spacing px); the slab is linear in z, so its faces are exact
  const nz = Math.ceil(T / px) + 5;
  const z0 = -T / 2 - 2 * px;
  const zFloor = T / 2 - T * Math.min(1, Math.max(0, p.depth));
  const data = new Float32Array(w * w * nz);
  for (let zi = 0; zi < nz; zi++) {
    const z = z0 + zi * px;
    const slab = Math.min(z + T / 2, T / 2 - z);
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
      const q = y * w + x;
      const ix = x - pad, iy = y - pad;
      const inside = ix >= 0 && iy >= 0 && ix < res && iy < res;
      const rim = inside ? (Math.min(ix, iy, res - 1 - ix, res - 1 - iy) + 0.5) * px : -px;
      const keep = inside ? -hole[iy * res + ix] * px : -px;
      data[q + w * w * zi] = Math.min(slab, rim, Math.max(keep, zFloor - z));
    }
  }
  return { mesh: marchingTetrahedra({ origin: [origin[0], origin[1], z0], cell: px, dims: [w, w, nz], data }, 0), thin, holes };
}

/** B. Block minus (or intersected with) the high-density region. */
export function subtractedVolume(g: VolumeGrid, p: SubtractParams): SubtractResult {
  const [nx, ny, nz] = g.dims;
  const c = g.cell;
  const lo = [0, 1, 2].map((a) => g.origin[a] + 2 * c);
  const hi = [0, 1, 2].map((a) => g.origin[a] + (g.dims[a] - 3) * c);
  const tp = removalThreshold(p);
  const zCut = hi[2] - Math.max(0, Math.min(1, p.depth)) * (hi[2] - lo[2]);
  const data = new Float32Array(g.data.length);
  const solid = new Uint8Array(g.data.length);
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const i = x + nx * (y + ny * z);
    const X = g.origin[0] + x * c, Y = g.origin[1] + y * c, Z = g.origin[2] + z * c;
    const b = Math.min(X - lo[0], hi[0] - X, Y - lo[1], hi[1] - Y, Z - lo[2], hi[2] - Z);
    const r = (p.invert ? tp - g.data[i] : g.data[i] - tp) * g.h;
    const zone = Z - zCut;
    const f = p.mode === 'subtractive' ? Math.min(b, Math.max(-r, -zone)) : Math.min(b, Math.min(r, zone));
    data[i] = f;
    solid[i] = f > 0 ? 1 : 0;
  }
  const mesh = marchingTetrahedra({ origin: g.origin, cell: c, dims: g.dims, data }, 0);
  const thin = { ...thinMaterial(solid, g.dims, (p.minWall * Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2])) / c), cellSize: c };
  return { mesh, thin, holes: 0 };
}
