/**
 * Exact Euclidean distance transform (Felzenszwalb & Huttenlocher),
 * separable over 1–3 axes. Used for minimum-wall checks and for keeping
 * perforations a minimum distance apart.
 */
const INF = 1e20;

function edt1(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

/**
 * Distance (in cells) from every cell to the nearest cell where `target` is 1.
 * dims: 2 or 3 axis lengths (x fastest).
 */
export function distanceTo(target: Uint8Array, dims: readonly number[]): Float32Array {
  const total = target.length;
  const g = new Float64Array(total);
  for (let i = 0; i < total; i++) g[i] = target[i] ? 0 : INF;
  const n = Math.max(...dims);
  const f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const strides = dims.map((_, a) => dims.slice(0, a).reduce((p, x) => p * x, 1));
  for (let a = 0; a < dims.length; a++) {
    const len = dims[a], st = strides[a];
    for (let base = 0; base < total; base++) {
      // iterate lines: base must have coordinate 0 along axis a
      if (Math.floor(base / st) % len !== 0) continue;
      for (let q = 0; q < len; q++) f[q] = g[base + q * st];
      edt1(f, len, d, v, z);
      for (let q = 0; q < len; q++) g[base + q * st] = d[q];
    }
  }
  const out = new Float32Array(total);
  for (let i = 0; i < total; i++) out[i] = Math.sqrt(g[i]);
  return out;
}

/**
 * Thin material: cells of `solid` removed by a morphological opening with a
 * ball of radius r = minWall / 2 (in cells). Opening keeps every part that a
 * ball of diameter minWall fits into; what remains is thinner than minWall.
 */
export function thinMaterial(solid: Uint8Array, dims: readonly number[], minWallCells: number): { thin: number; solid: number } {
  const r = minWallCells / 2;
  const empty = new Uint8Array(solid.length);
  let nSolid = 0;
  for (let i = 0; i < solid.length; i++) {
    empty[i] = solid[i] ? 0 : 1;
    nSolid += solid[i];
  }
  if (r <= 0.5 || nSolid === 0) return { thin: 0, solid: nSolid };
  const dEmpty = distanceTo(empty, dims);
  const eroded = new Uint8Array(solid.length);
  for (let i = 0; i < solid.length; i++) eroded[i] = solid[i] && dEmpty[i] > r ? 1 : 0;
  const dEro = distanceTo(eroded, dims);
  let thin = 0;
  for (let i = 0; i < solid.length; i++) if (solid[i] && !(dEro[i] <= r)) thin++;
  return { thin, solid: nSolid };
}
