import { autoDomain, densityCPU } from '../shader/fieldMath';
import { matrixCPU } from '../shader/recurrenceMath';
import { loopArea, marchingSquares, nestLoops, netArea } from './contours2d';
import type { Grid2D, Loop } from './contours2d';
import { extrudeShapes } from './extrude';
import { marchingTetrahedra } from './isosurface';
import { MeshBuilder } from './mesh';
import type { Mesh } from './mesh';
import { segmentUnits } from './segments';
import type { SplitMode } from './segments';

/**
 * Stratification (Phase 6 §4). The text is cut into ordered segments; each
 * segment k yields a scalar field f_k on the same square grid, and its
 * section is { f_k > 0 }:
 *   density      f = ρ_k / ρ_max − t           ρ_k: 2D density of the segment's units
 *                                                 (current layout, XY plane, shared domain)
 *   recurrence   f = M_k − t                    M_k: the segment's own recurrence matrix
 *                                                 (block mean, full relation)
 *   contour      f = min(ρ̂ − t, ¼ − |frac(6ρ̂) − ½|)   alternate bands of the density
 *   perforation  f = min(rim, t − ρ̂)            square plate minus the dense regions
 *   profile      f = r(θ) − |x|                 closed outline: radius r_j = 0.15 + 0.35·S_j/S_max
 *                                                 at angle θ_j = 2πj/L for the segment's units
 * Each section is contoured (marching squares) and extruded to its own
 * closed slab; slabs are stacked in text order. `loft` instead interpolates
 * the fields linearly between neighbouring layers and extracts one
 * continuous isosurface.
 */
export type StrataMethod = 'density' | 'recurrence' | 'contour' | 'perforation' | 'profile';

export interface StrataParams {
  split: SplitMode;
  segmentLength: number;
  method: StrataMethod;
  resolution: number;
  threshold: number;
  /** Kernel radius (fraction of the square). */
  radius: number;
  /** Layer width in world units. */
  scale: number;
  /** Thickness and gap as fractions of the width. */
  thickness: number;
  spacing: number;
  /** Rotation per layer (degrees). */
  rotation: number;
  loft: boolean;
  view: 'stack' | 'separated' | 'single' | 'exploded';
  single: number;
  explode: number;
  /** Assembly progress 0..1 (layers placed in text order). */
  progress: number;
}

export interface StrataLayer {
  start: number;
  end: number;
  z: number;
  area: number;
  outer: number;
  holes: number;
  /** Contours in layer coordinates (fraction of the width, centred). */
  loops: Loop[];
}

export interface StrataInput {
  pos: ArrayLike<number>;
  mask: ArrayLike<number> | null;
  count: number;
  units: readonly string[];
  S: ArrayLike<number>;
  prev: ArrayLike<number>;
}

export function buildStrata(inp: StrataInput, p: StrataParams): { mesh: Mesh; layers: StrataLayer[]; merged: boolean; pad: number } {
  const { ranges, merged } = segmentUnits(inp.units, p.split, p.segmentLength);
  const r = Math.max(16, Math.min(512, Math.floor(p.resolution)));
  const pad = 2;
  const w = r + 2 * pad;
  const dom = autoDomain(inp.pos, inp.mask, inp.count, 'XY', 0.1);
  // global maximum of the density over all layers (shared basis)
  const dens: Float32Array[] = [];
  let gmax = 0;
  const needDensity = p.method === 'density' || p.method === 'contour' || p.method === 'perforation';
  if (needDensity) {
    for (const [a, b] of ranges) {
      const m = new Uint8Array(inp.count);
      for (let i = a; i < b; i++) m[i] = inp.mask ? inp.mask[i] : 1;
      const d = densityCPU(inp.pos, m, inp.count, 'XY', dom, { resolution: r, radius: p.radius, strength: 1 });
      for (let k = 0; k < d.length; k++) gmax = Math.max(gmax, d[k]);
      dens.push(d);
    }
  }
  let smax = 1;
  for (let i = 0; i < inp.count; i++) smax = Math.max(smax, inp.S[i]);
  const fieldOf = (k: number): Float32Array => {
    const [a, b] = ranges[k];
    const out = new Float32Array(w * w).fill(-1);
    const t = p.threshold;
    const at = (x: number, y: number) => (y + pad) * w + x + pad;
    if (needDensity) {
      const d = dens[k];
      for (let y = 0; y < r; y++) for (let x = 0; x < r; x++) {
        const v = gmax > 0 ? d[y * r + x] / gmax : 0;
        let f: number;
        if (p.method === 'density') f = v - t;
        else if (p.method === 'contour') {
          const q = (v * 6) % 1;
          f = Math.min(v - t, 0.25 - Math.abs(q - 0.5));
        } else {
          const rim = Math.min(x, y, r - 1 - x, r - 1 - y) + 0.5;
          f = Math.min(rim * 0.05, t - v);
        }
        out[at(x, y)] = f;
      }
    } else if (p.method === 'recurrence') {
      const M = matrixCPU(inp.S, inp.prev, inp.count, { i0: a, j0: a, span: Math.max(1, b - a) }, r, { relation: 'full', intervalMin: 1, intervalMax: 1e9, ngram: 1 });
      for (let y = 0; y < r; y++) for (let x = 0; x < r; x++) out[at(x, y)] = M[y * r + x] - t;
    } else {
      const L = b - a;
      const rad = (j: number) => 0.15 + (0.35 * inp.S[a + (((j % L) + L) % L)]) / smax;
      for (let y = 0; y < r; y++) for (let x = 0; x < r; x++) {
        const u = (x + 0.5) / r - 0.5, v = (y + 0.5) / r - 0.5;
        let th = Math.atan2(v, u);
        if (th < 0) th += 2 * Math.PI;
        const s = (th / (2 * Math.PI)) * L;
        const j = Math.floor(s), fr = s - j;
        const rr = L > 1 ? rad(j) * (1 - fr) + rad(j + 1) * fr : rad(0);
        out[at(x, y)] = rr - Math.hypot(u, v);
      }
    }
    return out;
  };
  const grid = (data: Float32Array): Grid2D => ({ w, h: w, origin: [(-pad + 0.5) / r - 0.5, (-pad + 0.5) / r - 0.5], cell: 1 / r, data });
  const T = p.thickness * p.scale, G = p.spacing * p.scale;
  const L = ranges.length;
  const visible = Math.min(L, Math.max(0, p.progress * L));
  const layers: StrataLayer[] = [];
  const b = new MeshBuilder(4096, 8192);
  const fields: Float32Array[] = [];
  for (let k = 0; k < L; k++) {
    const f = fieldOf(k);
    if (p.loft) fields.push(f);
    const loops = marchingSquares(grid(f), 0);
    const area = netArea(loops) * p.scale * p.scale;
    let outer = 0, holes = 0;
    for (const l of loops) if (loopArea(l) > 0) outer++;
    else holes++;
    let z = k * (T + G);
    if (p.view === 'exploded') z = k * (T + G) * Math.max(1, p.explode);
    // assembly: layers enter in text order, the current one descends into place
    const lag = visible - k;
    if (!p.loft && lag < 1) {
      if (lag <= 0) {
        layers.push({ start: ranges[k][0], end: ranges[k][1], z, area, outer, holes, loops });
        continue;
      }
      z += (1 - lag) * p.scale * 0.5;
    }
    layers.push({ start: ranges[k][0], end: ranges[k][1], z, area, outer, holes, loops });
    if (p.loft) continue;
    if (p.view === 'single' && k !== Math.min(L - 1, Math.max(0, Math.floor(p.single)))) continue;
    const ang = (k * p.rotation * Math.PI) / 180;
    const cos = Math.cos(ang), sin = Math.sin(ang);
    let ox = 0, oy = 0, oz = z;
    if (p.view === 'separated') {
      const cols = Math.ceil(Math.sqrt(L));
      ox = ((k % cols) - (cols - 1) / 2) * p.scale * 1.15;
      oy = (((cols - 1) / 2) - Math.floor(k / cols)) * p.scale * 1.15;
      oz = 0;
    }
    if (p.view === 'single') oz = 0;
    const mesh = extrudeShapes(nestLoops(loops), 0, T, (x, y, zz) => [ox + (x * cos - y * sin) * p.scale, oy + (x * sin + y * cos) * p.scale, oz + zz]);
    b.append(mesh);
  }
  if (p.loft && L > 0) {
    // lattice: xy from the layer grid (cell = width / r); z through layer centres, linear in between
    const cell = p.scale / r;
    const step = T + G;
    const shown = Math.max(0, Math.min(L, Math.ceil(visible)));
    const nzIn = Math.max(1, Math.round(((shown - 1) * step) / cell) + 1);
    const nz = nzIn + 4;
    const data = new Float32Array(w * w * nz).fill(-1);
    for (let zi = 2; zi < nzIn + 2; zi++) {
      const zz = (zi - 2) * cell;
      const s = step > 0 ? zz / step : 0;
      const k0 = Math.min(shown - 1, Math.floor(s)), k1 = Math.min(shown - 1, k0 + 1), t = Math.min(1, s - k0);
      for (let q = 0; q < w * w; q++) data[q + w * w * zi] = fields[k0][q] * (1 - t) + fields[k1][q] * t;
    }
    const m = marchingTetrahedra({ origin: [((-pad + 0.5) / r - 0.5) * p.scale, ((-pad + 0.5) / r - 0.5) * p.scale, -2 * cell], cell, dims: [w, w, nz], data }, 0);
    b.append(m);
  }
  return { mesh: b.build(), layers, merged, pad };
}
