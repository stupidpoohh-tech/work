import { MeshBuilder } from './mesh';
import type { Mesh } from './mesh';

/** Scalar values on a regular lattice (x fastest). */
export interface ScalarLattice {
  origin: [number, number, number];
  cell: number;
  dims: [number, number, number];
  data: Float32Array;
}

/**
 * Isosurface extraction — Marching Tetrahedra (Phase 6 §3).
 *
 * Each lattice cube is split into 6 tetrahedra sharing the main diagonal
 * (Kuhn / Freudenthal decomposition). The split is translation invariant,
 * so neighbouring cubes agree on every shared face: the surface has no
 * cracks and, unlike table-based Marching Cubes, no ambiguous cases.
 *
 *   solid   = { x : f(x) > iso }
 *   vertex  on a lattice edge (a, b) with f(a) > iso ≥ f(b):
 *           t = (iso − f(a)) / (f(b) − f(a)),  clamped to [1e-3, 1 − 1e-3]
 *           (the clamp keeps distinct edges from producing coincident vertices)
 *   triangles oriented with normals pointing out of the solid.
 * Vertices are shared through their lattice edge, so the mesh is indexed
 * and, when f ≤ iso on the lattice border, closed and 2-manifold.
 */
const PERMS = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];
const TETS = PERMS.map(([a, b]) => [0, 1 << a, (1 << a) | (1 << b), 7]);

export function marchingTetrahedra(g: ScalarLattice, iso: number): Mesh {
  const [nx, ny, nz] = g.dims;
  const d = g.data;
  const out = new MeshBuilder(4096, 8192);
  const edgeVert = new Map<number, number>();
  const N = nx * ny * nz;
  const cornerIdx = new Int32Array(8);
  const cornerVal = new Float64Array(8);
  const cornerPos = new Float64Array(24);
  const vertexOn = (a: number, b: number): number => {
    // a, b: corner slots in the current cube
    const ga = cornerIdx[a], gb = cornerIdx[b];
    const key = ga < gb ? ga * N + gb : gb * N + ga;
    const hit = edgeVert.get(key);
    if (hit !== undefined) return hit;
    const va = cornerVal[a], vb = cornerVal[b];
    let t = (iso - va) / (vb - va);
    if (!(t >= 1e-3)) t = 1e-3;
    if (t > 1 - 1e-3) t = 1 - 1e-3;
    const v = out.vertex(
      cornerPos[3 * a] + (cornerPos[3 * b] - cornerPos[3 * a]) * t,
      cornerPos[3 * a + 1] + (cornerPos[3 * b + 1] - cornerPos[3 * a + 1]) * t,
      cornerPos[3 * a + 2] + (cornerPos[3 * b + 2] - cornerPos[3 * a + 2]) * t,
    );
    edgeVert.set(key, v);
    return v;
  };
  // Orientation from edge midpoints (never degenerate): true = flip a, b, c.
  const mid = (e: [number, number]) => [0, 1, 2].map((k) => (cornerPos[3 * e[0] + k] + cornerPos[3 * e[1] + k]) / 2);
  const flip = (ea: [number, number], eb: [number, number], ec: [number, number], inside: number[], outside: number[]) => {
    const pa = mid(ea), pb = mid(eb), pc = mid(ec);
    const ux = pb[0] - pa[0], uy = pb[1] - pa[1], uz = pb[2] - pa[2];
    const vx = pc[0] - pa[0], vy = pc[1] - pa[1], vz = pc[2] - pa[2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const dir = [0, 0, 0];
    for (const o of outside) for (let k = 0; k < 3; k++) dir[k] += cornerPos[3 * o + k] / outside.length;
    for (const i of inside) for (let k = 0; k < 3; k++) dir[k] -= cornerPos[3 * i + k] / inside.length;
    return n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2] < 0;
  };
  for (let z = 0; z < nz - 1; z++)
    for (let y = 0; y < ny - 1; y++)
      for (let x = 0; x < nx - 1; x++) {
        let nin = 0;
        for (let c = 0; c < 8; c++) {
          const ix = x + (c & 1), iy = y + ((c >> 1) & 1), iz = z + ((c >> 2) & 1);
          const gi = ix + nx * (iy + ny * iz);
          cornerIdx[c] = gi;
          cornerVal[c] = d[gi];
          if (d[gi] > iso) nin++;
        }
        if (nin === 0 || nin === 8) continue;
        for (let c = 0; c < 8; c++) {
          cornerPos[3 * c] = g.origin[0] + (x + (c & 1)) * g.cell;
          cornerPos[3 * c + 1] = g.origin[1] + (y + ((c >> 1) & 1)) * g.cell;
          cornerPos[3 * c + 2] = g.origin[2] + (z + ((c >> 2) & 1)) * g.cell;
        }
        for (const tet of TETS) {
          const ins: number[] = [], outs: number[] = [];
          for (const c of tet) (cornerVal[c] > iso ? ins : outs).push(c);
          if (ins.length === 0 || ins.length === 4) continue;
          if (ins.length === 1 || ins.length === 3) {
            const [p, q] = ins.length === 1 ? [ins[0], outs] : [outs[0], ins];
            const a = vertexOn(p, q[0]), b = vertexOn(p, q[1]), c = vertexOn(p, q[2]);
            if (flip([p, q[0]], [p, q[1]], [p, q[2]], ins, outs)) out.tri(a, c, b);
            else out.tri(a, b, c);
          } else {
            const [a, b] = ins, [c, e] = outs;
            const ac = vertexOn(a, c), ad = vertexOn(a, e), bd = vertexOn(b, e), bc = vertexOn(b, c);
            if (flip([a, c], [a, e], [b, e], ins, outs)) {
              out.tri(ac, bd, ad);
              out.tri(ac, bc, bd);
            } else {
              out.tri(ac, ad, bd);
              out.tri(ac, bd, bc);
            }
          }
        }
      }
  return out.build();
}
