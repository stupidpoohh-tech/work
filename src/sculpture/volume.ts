/**
 * Volumetric density field (Phase 6 §1).
 *
 * Every unit i contributes a 3D biweight kernel around its position p_i:
 *     ρ(x) = Σ_i  s · w_i · (1 − |x − p_i|² / h²)²     for |x − p_i| < h
 * on a regular lattice. Contributions add (no compositing, no outline is
 * imposed). w_i is the density weight: 1, or an encoding value divided by
 * its maximum (S, C, R, D, index). Positions are scaled per axis about the
 * centre of their bounding box (axis scale) before splatting.
 *
 * The lattice is padded by h + 2 cells, so ρ = 0 on its border: every
 * isosurface extracted from it is closed.
 */
export type DensityWeight = 'uniform' | 'S' | 'C' | 'R' | 'D' | 'index';

export interface VolumeDomain {
  /** Lattice point (0,0,0). */
  origin: [number, number, number];
  /** Lattice spacing (isotropic). */
  cell: number;
  /** Lattice points per axis. */
  dims: [number, number, number];
  /** Centre used for axis scaling. */
  center: [number, number, number];
  /** Kernel radius in world units. */
  h: number;
}

export interface VolumeGrid extends VolumeDomain {
  /** Normalized density at every lattice point (x fastest). */
  data: Float32Array;
  /** Maximum raw density (before normalization). */
  rawMax: number;
  /** Reference the field was divided by. */
  reference: number;
}

export interface VolumeParams {
  /** Lattice cells along the longest side of the data bounds. */
  resolution: number;
  /** Kernel radius, fraction of the longest side. */
  radius: number;
  strength: number;
  axisScale: [number, number, number];
  weight: DensityWeight;
  normalization: 'auto' | 'fixed';
  reference: number;
}

export interface EncodingColumns {
  count: number;
  S: ArrayLike<number>;
  C: ArrayLike<number>;
  R: ArrayLike<number>;
  D: ArrayLike<number>;
}

export function unitWeights(e: EncodingColumns, kind: DensityWeight): Float32Array {
  const w = new Float32Array(e.count);
  if (kind === 'uniform') return w.fill(1);
  if (kind === 'index') {
    for (let i = 0; i < e.count; i++) w[i] = e.count > 1 ? i / (e.count - 1) : 1;
    return w;
  }
  const col = e[kind];
  let m = 0;
  for (let i = 0; i < e.count; i++) m = Math.max(m, col[i]);
  for (let i = 0; i < e.count; i++) w[i] = m > 0 ? col[i] / m : 0;
  return w;
}

/** Scaled position of unit i. */
export function scaledPoint(pos: ArrayLike<number>, i: number, center: readonly number[], s: readonly number[]): [number, number, number] {
  return [center[0] + (pos[3 * i] - center[0]) * s[0], center[1] + (pos[3 * i + 1] - center[1]) * s[1], center[2] + (pos[3 * i + 2] - center[2]) * s[2]];
}

/** Lattice covering the (axis-scaled) points with zero border. */
export function volumeDomain(pos: ArrayLike<number>, mask: ArrayLike<number> | null, count: number, p: Pick<VolumeParams, 'resolution' | 'radius' | 'axisScale'>): VolumeDomain {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    if (mask && !mask[i]) continue;
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], pos[3 * i + a]);
      hi[a] = Math.max(hi[a], pos[3 * i + a]);
    }
  }
  if (lo[0] === Infinity) for (let a = 0; a < 3; a++) (lo[a] = -1), (hi[a] = 1);
  const center: [number, number, number] = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const side = [0, 1, 2].map((a) => (hi[a] - lo[a]) * Math.abs(p.axisScale[a]));
  const L = Math.max(1e-6, ...side);
  const res = Math.max(4, Math.floor(p.resolution));
  const cell = L / res;
  const h = Math.max(cell * 0.5, p.radius * L);
  const pad = h + 2 * cell;
  const dims = side.map((s) => Math.ceil((s + 2 * pad) / cell) + 1) as [number, number, number];
  const origin = [0, 1, 2].map((a) => center[a] - ((dims[a] - 1) * cell) / 2) as [number, number, number];
  return { origin, cell, dims, center, h };
}

/** Raw accumulated density on the lattice. */
export function splatVolume(pos: ArrayLike<number>, mask: ArrayLike<number> | null, count: number, weights: Float32Array, dom: VolumeDomain, strength: number, axisScale: readonly number[]): Float32Array {
  const [nx, ny, nz] = dom.dims;
  const out = new Float32Array(nx * ny * nz);
  const h = dom.h, h2 = h * h, c = dom.cell;
  for (let i = 0; i < count; i++) {
    if (mask && !mask[i]) continue;
    const w = weights[i] * strength;
    if (!(w > 0)) continue;
    const p = scaledPoint(pos, i, dom.center, axisScale);
    const g = [0, 1, 2].map((a) => (p[a] - dom.origin[a]) / c);
    const r = h / c;
    const x0 = Math.max(0, Math.ceil(g[0] - r)), x1 = Math.min(nx - 1, Math.floor(g[0] + r));
    const y0 = Math.max(0, Math.ceil(g[1] - r)), y1 = Math.min(ny - 1, Math.floor(g[1] + r));
    const z0 = Math.max(0, Math.ceil(g[2] - r)), z1 = Math.min(nz - 1, Math.floor(g[2] + r));
    for (let z = z0; z <= z1; z++) {
      const dz = (z - g[2]) * c;
      for (let y = y0; y <= y1; y++) {
        const dy = (y - g[1]) * c;
        const dyz = dy * dy + dz * dz;
        if (dyz >= h2) continue;
        const row = nx * (y + ny * z);
        for (let x = x0; x <= x1; x++) {
          const dx = (x - g[0]) * c;
          const d2 = dx * dx + dyz;
          if (d2 >= h2) continue;
          const q = 1 - d2 / h2;
          out[row + x] += w * q * q;
        }
      }
    }
  }
  return out;
}

/** Density field: raw splat divided by its maximum (auto) or a fixed reference. */
export function buildVolume(
  pos: ArrayLike<number>,
  mask: ArrayLike<number> | null,
  enc: EncodingColumns,
  p: VolumeParams,
  domain: VolumeDomain | null = null,
  referenceOverride: number | null = null,
): VolumeGrid {
  const dom = domain ?? volumeDomain(pos, mask, enc.count, p);
  const raw = splatVolume(pos, mask, enc.count, unitWeights(enc, p.weight), dom, p.strength, p.axisScale);
  let rawMax = 0;
  for (let k = 0; k < raw.length; k++) if (raw[k] > rawMax) rawMax = raw[k];
  const reference = referenceOverride ?? (p.normalization === 'auto' ? rawMax : p.reference);
  if (reference > 0) for (let k = 0; k < raw.length; k++) raw[k] /= reference;
  return { ...dom, data: raw, rawMax, reference };
}

/** Trilinear sample of the lattice at world position (0 outside). */
export function sampleVolume(g: Pick<VolumeGrid, 'origin' | 'cell' | 'dims' | 'data'>, x: number, y: number, z: number): number {
  const [nx, ny, nz] = g.dims;
  const fx = (x - g.origin[0]) / g.cell, fy = (y - g.origin[1]) / g.cell, fz = (z - g.origin[2]) / g.cell;
  if (fx < 0 || fy < 0 || fz < 0 || fx > nx - 1 || fy > ny - 1 || fz > nz - 1) return 0;
  const x0 = Math.min(nx - 2, Math.floor(fx)), y0 = Math.min(ny - 2, Math.floor(fy)), z0 = Math.min(nz - 2, Math.floor(fz));
  const tx = fx - x0, ty = fy - y0, tz = fz - z0;
  const at = (i: number, j: number, k: number) => g.data[i + nx * (j + ny * k)];
  const c00 = at(x0, y0, z0) * (1 - tx) + at(x0 + 1, y0, z0) * tx;
  const c10 = at(x0, y0 + 1, z0) * (1 - tx) + at(x0 + 1, y0 + 1, z0) * tx;
  const c01 = at(x0, y0, z0 + 1) * (1 - tx) + at(x0 + 1, y0, z0 + 1) * tx;
  const c11 = at(x0, y0 + 1, z0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1, z0 + 1) * tx;
  return (c00 * (1 - ty) + c10 * ty) * (1 - tz) + (c01 * (1 - ty) + c11 * ty) * tz;
}
