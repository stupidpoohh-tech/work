import { MeshBuilder } from './mesh';
import type { Mesh } from './mesh';
import type { ScalarLattice } from './isosurface';

/**
 * Voxel sculpture (Phase 6 §2).
 *
 *   occupied(i,j,k) = [ f(i,j,k) ≥ threshold ]   (inverted: < threshold, inside the lattice)
 *   shell           = occupied voxels with at least one empty face neighbour
 *   interior        = occupied voxels whose six face neighbours are occupied
 * Each voxel is a cube of side `cell` centred on its lattice point.
 * The exported mesh keeps only faces between an occupied and an empty voxel
 * (internal faces removed); cube corners are shared, so the mesh is closed.
 * Voxels touching only along an edge or a corner produce non-manifold
 * edges/vertices — these are reported by the inspector, not hidden.
 */
export interface Occupancy {
  dims: [number, number, number];
  origin: [number, number, number];
  cell: number;
  occ: Uint8Array;
  count: number;
}

export function occupancy(g: ScalarLattice, threshold: number, invert: boolean, shell: boolean): Occupancy {
  const [nx, ny, nz] = g.dims;
  const occ = new Uint8Array(nx * ny * nz);
  for (let k = 0; k < occ.length; k++) occ[k] = (g.data[k] >= threshold) !== invert ? 1 : 0;
  // an inverted occupancy must not touch the lattice border with "infinite" material
  if (invert) clearBorder(occ, g.dims);
  let result = occ;
  if (shell) {
    result = new Uint8Array(occ.length);
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const i = x + nx * (y + ny * z);
      if (occ[i] && !isInterior(occ, g.dims, x, y, z)) result[i] = 1;
    }
  }
  let count = 0;
  for (let k = 0; k < result.length; k++) count += result[k];
  return { dims: g.dims, origin: g.origin, cell: g.cell, occ: result, count };
}

function clearBorder(occ: Uint8Array, [nx, ny, nz]: [number, number, number]): void {
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++)
    if (x === 0 || y === 0 || z === 0 || x === nx - 1 || y === ny - 1 || z === nz - 1) occ[x + nx * (y + ny * z)] = 0;
}

export function isOcc(o: Uint8Array, [nx, ny, nz]: readonly number[], x: number, y: number, z: number): boolean {
  return x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz && o[x + nx * (y + ny * z)] === 1;
}

export function isInterior(o: Uint8Array, d: readonly number[], x: number, y: number, z: number): boolean {
  return isOcc(o, d, x + 1, y, z) && isOcc(o, d, x - 1, y, z) && isOcc(o, d, x, y + 1, z) && isOcc(o, d, x, y - 1, z) && isOcc(o, d, x, y, z + 1) && isOcc(o, d, x, y, z - 1);
}

/** Face-culled voxel surface with shared corners. */
export function voxelMesh(o: Occupancy): Mesh {
  const [nx, ny, nz] = o.dims;
  const cx = nx + 1, cy = ny + 1;
  const corner = new Map<number, number>();
  const b = new MeshBuilder(o.count * 2 + 8, o.count * 4 + 8);
  const cv = (i: number, j: number, k: number) => {
    const key = i + cx * (j + cy * k);
    let v = corner.get(key);
    if (v === undefined) {
      v = b.vertex(o.origin[0] + (i - 0.5) * o.cell, o.origin[1] + (j - 0.5) * o.cell, o.origin[2] + (k - 0.5) * o.cell);
      corner.set(key, v);
    }
    return v;
  };
  // axis a with (u, v) the next axes cyclically, so that u × v = a
  const AX = [
    [0, 1, 2],
    [1, 2, 0],
    [2, 0, 1],
  ];
  const c = [0, 0, 0];
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    if (!o.occ[x + nx * (y + ny * z)]) continue;
    const p = [x, y, z];
    for (const [a, u, v] of AX)
      for (const s of [1, -1]) {
        const q = [x, y, z];
        q[a] += s;
        if (isOcc(o.occ, o.dims, q[0], q[1], q[2])) continue;
        const plane = p[a] + (s > 0 ? 1 : 0);
        const quad = [
          [p[u], p[v]],
          [p[u] + 1, p[v]],
          [p[u] + 1, p[v] + 1],
          [p[u], p[v] + 1],
        ].map(([cu, cvv]) => {
          c[a] = plane;
          c[u] = cu;
          c[v] = cvv;
          return cv(c[0], c[1], c[2]);
        });
        if (s > 0) b.quad(quad[0], quad[1], quad[2], quad[3]);
        else b.quad(quad[0], quad[3], quad[2], quad[1]);
      }
  }
  return b.build();
}

/** Lattice coordinates of voxels by class, for instanced display. */
export function voxelList(o: Occupancy, which: 'all' | 'exterior' | 'interior'): Int32Array {
  const [nx, ny, nz] = o.dims;
  const out: number[] = [];
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    if (!o.occ[x + nx * (y + ny * z)]) continue;
    if (which !== 'all') {
      const inner = isInterior(o.occ, o.dims, x, y, z);
      if ((which === 'interior') !== inner) continue;
    }
    out.push(x, y, z);
  }
  return Int32Array.from(out);
}

/**
 * Enclosed cavities: empty voxels not connected (6-neighbourhood) to the
 * lattice border. Returns the number of cavities and their voxel count.
 */
export function cavities(o: Occupancy): { count: number; voxels: number } {
  const [nx, ny, nz] = o.dims;
  const seen = new Uint8Array(o.occ.length);
  const stack: number[] = [];
  const flood = (start: number) => {
    let n = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      n++;
      const x = i % nx, y = Math.floor(i / nx) % ny, z = Math.floor(i / (nx * ny));
      const nb = [x > 0 ? i - 1 : -1, x < nx - 1 ? i + 1 : -1, y > 0 ? i - nx : -1, y < ny - 1 ? i + nx : -1, z > 0 ? i - nx * ny : -1, z < nz - 1 ? i + nx * ny : -1];
      for (const j of nb) if (j >= 0 && !seen[j] && !o.occ[j]) {
        seen[j] = 1;
        stack.push(j);
      }
    }
    return n;
  };
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    if (x === 0 || y === 0 || z === 0 || x === nx - 1 || y === ny - 1 || z === nz - 1) {
      const i = x + nx * (y + ny * z);
      if (!seen[i] && !o.occ[i]) flood(i);
    }
  }
  let count = 0, voxels = 0;
  for (let i = 0; i < o.occ.length; i++) if (!seen[i] && !o.occ[i]) {
    count++;
    voxels += flood(i);
  }
  return { count, voxels };
}
