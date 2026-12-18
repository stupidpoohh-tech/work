import type { Mesh } from './mesh';
import type { MeshStats } from './analysis';

/**
 * Binary STL (little endian): 80-byte header, uint32 triangle count, then per
 * triangle normal + 3 vertices (float32) and a uint16 attribute. STL carries
 * no units; coordinates are the lab's world units.
 */
export function toSTL(m: Mesh, header = 'f(r,o)m sculpture'): ArrayBuffer {
  const F = m.indices.length / 3;
  const buf = new ArrayBuffer(84 + 50 * F);
  const dv = new DataView(buf);
  for (let k = 0; k < Math.min(80, header.length); k++) dv.setUint8(k, header.charCodeAt(k) & 0x7f);
  dv.setUint32(80, F, true);
  const P = m.positions, I = m.indices;
  let o = 84;
  for (let f = 0; f < F; f++) {
    const a = I[3 * f], b = I[3 * f + 1], c = I[3 * f + 2];
    const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
    const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    for (const x of [nx, ny, nz]) {
      dv.setFloat32(o, x, true);
      o += 4;
    }
    for (const v of [a, b, c])
      for (let k = 0; k < 3; k++) {
        dv.setFloat32(o, P[3 * v + k], true);
        o += 4;
      }
    dv.setUint16(o, 0, true);
    o += 2;
  }
  return buf;
}

export type IssueLevel = 'ok' | 'warn' | 'error';
export interface ValidationItem {
  level: IssueLevel;
  check: string;
  detail: string;
  fix?: string;
}

/**
 * Pre-export validation (Phase 6 §12). Passing it means the file describes a
 * closed, consistently oriented, manifold surface. It does NOT mean the
 * object is printable: material, process, size, overhangs and supports are
 * outside what the geometry alone can tell.
 */
export function validateMesh(s: MeshStats, thin: { thin: number; solid: number; cellSize: number; minWall: number } | null): ValidationItem[] {
  const out: ValidationItem[] = [];
  const add = (level: IssueLevel, check: string, detail: string, fix?: string) => out.push({ level, check, detail, fix });
  if (s.faces === 0) add('error', 'geometry', 'no triangles', 'lower the threshold / isovalue or raise progress');
  add(s.nonFinite ? 'error' : 'ok', 'coordinates', s.nonFinite ? `${s.nonFinite} NaN / Infinity values` : 'all finite');
  add(s.degenerateFaces ? 'warn' : 'ok', 'degenerate triangles', String(s.degenerateFaces), s.degenerateFaces ? 'turn simplification off or change the resolution' : undefined);
  add(s.boundaryEdges ? 'error' : 'ok', 'open boundary', s.boundaryEdges ? `${s.boundaryEdges} boundary edges — not watertight` : 'closed', s.boundaryEdges ? 'give the surface a thickness (relief / crease) or keep the default lattice padding' : undefined);
  add(s.nonManifoldEdges ? 'error' : 'ok', 'non-manifold edges', String(s.nonManifoldEdges), s.nonManifoldEdges ? 'voxels touching only at an edge, or clustering simplification: raise the resolution, smooth, or switch to isosurface' : undefined);
  add(s.orientationConflicts ? 'error' : 'ok', 'face orientation', s.orientationConflicts ? `${s.orientationConflicts} edges with inconsistent winding` : 'consistent');
  if (s.volume !== null) add(s.volume > 0 ? 'ok' : 'error', 'normals', s.volume > 0 ? 'outward (positive volume)' : 'inward (negative volume)');
  else add('warn', 'volume', 'not computable: the mesh is not closed and manifold');
  add(s.components > 1 ? 'warn' : 'ok', 'separate parts', `${s.components} connected component${s.components === 1 ? '' : 's'}`, s.components > 1 ? 'lower the threshold, enlarge the kernel radius, or accept several parts' : undefined);
  if (thin) {
    const pct = thin.solid ? (100 * thin.thin) / thin.solid : 0;
    add(thin.thin ? 'warn' : 'ok', 'minimum wall', thin.solid ? `${pct.toFixed(2)}% of material thinner than ${thin.minWall.toPrecision(3)} (distance-transform estimate, cell ${thin.cellSize.toPrecision(3)})` : 'no material', thin.thin ? 'raise thickness / threshold margin, or enforce the minimum wall' : undefined);
  } else add('warn', 'minimum wall', 'not checked for this mode (no occupancy grid)');
  return out;
}
