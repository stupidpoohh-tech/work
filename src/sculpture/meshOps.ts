import type { Mesh } from './mesh';
import { sampleVolume } from './volume';
import type { VolumeGrid } from './volume';

/** One-ring neighbours (CSR) of every vertex. */
function neighbours(m: Mesh): { start: Int32Array; list: Int32Array } {
  const V = m.positions.length / 3, I = m.indices;
  const deg = new Int32Array(V + 1);
  for (let k = 0; k < I.length; k++) deg[I[k] + 1] += 2;
  for (let v = 0; v < V; v++) deg[v + 1] += deg[v];
  const list = new Int32Array(deg[V]);
  const fill = deg.slice(0, V);
  for (let f = 0; f < I.length; f += 3)
    for (let e = 0; e < 3; e++) {
      const a = I[f + e], b = I[f + ((e + 1) % 3)], c = I[f + ((e + 2) % 3)];
      list[fill[a]++] = b;
      list[fill[a]++] = c;
    }
  return { start: deg, list };
}

/**
 * Taubin λ|μ smoothing (λ = 0.5, μ = −0.53): a Laplacian step followed by an
 * inflating step, so repeated smoothing does not shrink the volume the way
 * plain Laplacian smoothing does. Connectivity is unchanged.
 */
export function taubinSmooth(m: Mesh, iterations: number): Mesh {
  if (iterations <= 0) return m;
  const V = m.positions.length / 3;
  const { start, list } = neighbours(m);
  let p = Float32Array.from(m.positions);
  const step = (factor: number) => {
    const q = new Float32Array(p.length);
    for (let v = 0; v < V; v++) {
      const s = start[v], e = start[v + 1];
      if (e === s) {
        q.set(p.subarray(3 * v, 3 * v + 3), 3 * v);
        continue;
      }
      for (let a = 0; a < 3; a++) {
        let sum = 0;
        for (let k = s; k < e; k++) sum += p[3 * list[k] + a];
        const avg = sum / (e - s);
        q[3 * v + a] = p[3 * v + a] + factor * (avg - p[3 * v + a]);
      }
    }
    p = q;
  };
  for (let i = 0; i < iterations; i++) {
    step(0.5);
    step(-0.53);
  }
  return { positions: p, indices: m.indices };
}

/**
 * Vertex-clustering simplification: vertices falling in the same cube of
 * side `size` merge into their mean; collapsed and duplicate triangles are
 * removed. Fast and deterministic, but it may create non-manifold edges —
 * the inspector reports them.
 */
export function clusterSimplify(m: Mesh, size: number): Mesh {
  if (!(size > 0)) return m;
  const V = m.positions.length / 3;
  const P = m.positions;
  const key = new Map<string, number>();
  const remap = new Int32Array(V);
  const sums: number[] = [];
  const counts: number[] = [];
  for (let v = 0; v < V; v++) {
    const k = `${Math.floor(P[3 * v] / size)},${Math.floor(P[3 * v + 1] / size)},${Math.floor(P[3 * v + 2] / size)}`;
    let id = key.get(k);
    if (id === undefined) {
      id = counts.length;
      key.set(k, id);
      sums.push(0, 0, 0);
      counts.push(0);
    }
    remap[v] = id;
    sums[3 * id] += P[3 * v];
    sums[3 * id + 1] += P[3 * v + 1];
    sums[3 * id + 2] += P[3 * v + 2];
    counts[id]++;
  }
  const positions = new Float32Array(counts.length * 3);
  for (let i = 0; i < counts.length; i++) for (let a = 0; a < 3; a++) positions[3 * i + a] = sums[3 * i + a] / counts[i];
  const tris: number[] = [];
  const seen = new Set<string>();
  for (let f = 0; f < m.indices.length; f += 3) {
    const a = remap[m.indices[f]], b = remap[m.indices[f + 1]], c = remap[m.indices[f + 2]];
    if (a === b || b === c || a === c) continue;
    const s = [a, b, c].sort((x, y) => x - y).join(',');
    if (seen.has(s)) continue;
    seen.add(s);
    tris.push(a, b, c);
  }
  return { positions, indices: Uint32Array.from(tris) };
}

/** Area-weighted vertex normals. */
export function vertexNormals(m: Mesh): Float32Array {
  const P = m.positions, I = m.indices;
  const n = new Float32Array(P.length);
  for (let f = 0; f < I.length; f += 3) {
    const a = I[f], b = I[f + 1], c = I[f + 2];
    const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
    const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const v of [a, b, c]) {
      n[3 * v] += nx;
      n[3 * v + 1] += ny;
      n[3 * v + 2] += nz;
    }
  }
  normalize(n);
  return n;
}

/** Normals from the density gradient: n = −∇ρ / |∇ρ| (outward, density decreases outward). */
export function gradientNormals(m: Mesh, g: VolumeGrid): Float32Array {
  const P = m.positions;
  const n = new Float32Array(P.length);
  const e = g.cell * 0.5;
  for (let v = 0; v < P.length; v += 3) {
    const x = P[v], y = P[v + 1], z = P[v + 2];
    n[v] = -(sampleVolume(g, x + e, y, z) - sampleVolume(g, x - e, y, z));
    n[v + 1] = -(sampleVolume(g, x, y + e, z) - sampleVolume(g, x, y - e, z));
    n[v + 2] = -(sampleVolume(g, x, y, z + e) - sampleVolume(g, x, y, z - e));
  }
  normalize(n);
  return n;
}

function normalize(n: Float32Array): void {
  for (let v = 0; v < n.length; v += 3) {
    const l = Math.hypot(n[v], n[v + 1], n[v + 2]);
    if (l > 0) {
      n[v] /= l;
      n[v + 1] /= l;
      n[v + 2] /= l;
    } else n[v + 2] = 1;
  }
}

/** Centroid of every connected component (for exploded views). */
export function componentCentroids(m: Mesh, faceComponent: Uint32Array, components: number): Float32Array {
  const c = new Float64Array(components * 4);
  const P = m.positions, I = m.indices;
  for (let f = 0; f < I.length / 3; f++) {
    const id = faceComponent[f];
    for (let k = 0; k < 3; k++) for (let a = 0; a < 3; a++) c[4 * id + a] += P[3 * I[3 * f + k] + a];
    c[4 * id + 3] += 3;
  }
  const out = new Float32Array(components * 3);
  for (let id = 0; id < components; id++) for (let a = 0; a < 3; a++) out[3 * id + a] = c[4 * id + a] / Math.max(1, c[4 * id + 3]);
  return out;
}
