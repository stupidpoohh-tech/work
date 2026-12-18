import type { Mesh } from './mesh';

/**
 * Geometry inspection (Phase 6 §9). Every number is computed from the
 * indexed mesh itself:
 *   edges        undirected vertex pairs used by triangles
 *   boundary     edges used by exactly one triangle (open border)
 *   non-manifold edges used by more than two triangles
 *   orientation  an interior edge must be traversed once in each direction
 *   degenerate   repeated vertex index, or area < 1e-12 · (bbox diagonal)²
 *   components   triangles connected through shared vertices (union–find)
 *   volume       ⅙ Σ a · (b × c), reported only for a closed, manifold,
 *                consistently oriented mesh (otherwise it is meaningless)
 *   genus        per closed component g = (2 − χ) / 2, χ = V − E + F;
 *                the number of handles / through-holes of the solid
 */
export interface MeshStats {
  vertices: number;
  faces: number;
  bbox: { min: [number, number, number]; max: [number, number, number] };
  area: number;
  volume: number | null;
  signedVolume: number;
  components: number;
  boundaryEdges: number;
  nonManifoldEdges: number;
  orientationConflicts: number;
  degenerateFaces: number;
  nonFinite: number;
  closed: boolean;
  /** Total genus over closed components (null when not closed). */
  genus: number | null;
  /** Component id per triangle. */
  faceComponent: Uint32Array;
  /** Up to 20 000 boundary / non-manifold edges as vertex pairs (for highlighting). */
  problemEdges: Uint32Array;
}

class DSU {
  p: Int32Array;
  constructor(n: number) {
    this.p = new Int32Array(n);
    for (let i = 0; i < n; i++) this.p[i] = i;
  }
  find(x: number): number {
    while (this.p[x] !== x) {
      this.p[x] = this.p[this.p[x]];
      x = this.p[x];
    }
    return x;
  }
  union(a: number, b: number): void {
    a = this.find(a);
    b = this.find(b);
    if (a !== b) this.p[a < b ? b : a] = a < b ? a : b;
  }
}

export function analyzeMesh(m: Mesh): MeshStats {
  const P = m.positions, I = m.indices;
  const V = P.length / 3, F = I.length / 3;
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let nonFinite = 0;
  for (let v = 0; v < V; v++)
    for (let a = 0; a < 3; a++) {
      const x = P[3 * v + a];
      if (!Number.isFinite(x)) {
        nonFinite++;
        continue;
      }
      if (x < min[a]) min[a] = x;
      if (x > max[a]) max[a] = x;
    }
  if (V === 0) for (let a = 0; a < 3; a++) min[a] = max[a] = 0;
  const diag2 = (max[0] - min[0]) ** 2 + (max[1] - min[1]) ** 2 + (max[2] - min[2]) ** 2;
  const eps = 1e-12 * Math.max(diag2, 1e-30);
  let area = 0, vol6 = 0, degenerate = 0;
  // edge map: key = min * V + max → [count, net direction]
  const edges = new Map<number, number>();
  const dirs = new Map<number, number>();
  const dsu = new DSU(V);
  for (let f = 0; f < F; f++) {
    const a = I[3 * f], b = I[3 * f + 1], c = I[3 * f + 2];
    const ax = P[3 * a], ay = P[3 * a + 1], az = P[3 * a + 2];
    const ux = P[3 * b] - ax, uy = P[3 * b + 1] - ay, uz = P[3 * b + 2] - az;
    const vx = P[3 * c] - ax, vy = P[3 * c + 1] - ay, vz = P[3 * c + 2] - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const a2 = nx * nx + ny * ny + nz * nz;
    if (a === b || b === c || a === c || Math.sqrt(a2) / 2 < eps) degenerate++;
    area += Math.sqrt(a2) / 2;
    vol6 += ax * nx + ay * ny + az * nz;
    dsu.union(a, b);
    dsu.union(a, c);
    for (const [s, t] of [[a, b], [b, c], [c, a]]) {
      const key = s < t ? s * V + t : t * V + s;
      edges.set(key, (edges.get(key) ?? 0) + 1);
      dirs.set(key, (dirs.get(key) ?? 0) + (s < t ? 1 : -1));
    }
  }
  let boundary = 0, nonManifold = 0, conflicts = 0;
  const problems: number[] = [];
  for (const [key, n] of edges) {
    if (n === 1) boundary++;
    else if (n > 2) nonManifold++;
    else if (dirs.get(key) !== 0) conflicts++;
    if (n !== 2 && problems.length < 40000) problems.push(Math.floor(key / V), key % V);
  }
  // components (over vertices used by faces)
  const compOf = new Map<number, number>();
  const faceComponent = new Uint32Array(F);
  for (let f = 0; f < F; f++) {
    const r = dsu.find(I[3 * f]);
    let id = compOf.get(r);
    if (id === undefined) compOf.set(r, (id = compOf.size));
    faceComponent[f] = id;
  }
  const closed = F > 0 && boundary === 0 && nonManifold === 0;
  let genus: number | null = null;
  if (closed) {
    // χ per component
    const C = compOf.size;
    const fc = new Float64Array(C), ec = new Float64Array(C), vc = new Float64Array(C);
    for (let f = 0; f < F; f++) fc[faceComponent[f]]++;
    const used = new Uint8Array(V);
    for (let f = 0; f < F; f++)
      for (let k = 0; k < 3; k++) {
        const v = I[3 * f + k];
        if (!used[v]) {
          used[v] = 1;
          vc[faceComponent[f]]++;
        }
      }
    for (const key of edges.keys()) {
      const v = Math.floor(key / V);
      ec[compOf.get(dsu.find(v))!]++;
    }
    genus = 0;
    for (let k = 0; k < C; k++) genus += (2 - (vc[k] - ec[k] + fc[k])) / 2;
  }
  const signedVolume = vol6 / 6;
  return {
    vertices: V,
    faces: F,
    bbox: { min, max },
    area,
    volume: closed && conflicts === 0 ? signedVolume : null,
    signedVolume,
    components: compOf.size,
    boundaryEdges: boundary,
    nonManifoldEdges: nonManifold,
    orientationConflicts: conflicts,
    degenerateFaces: degenerate,
    nonFinite,
    closed,
    genus,
    faceComponent,
    problemEdges: Uint32Array.from(problems),
  };
}
