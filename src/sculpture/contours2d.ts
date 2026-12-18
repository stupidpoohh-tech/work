/**
 * 2D contours (marching squares) and polygon utilities.
 *
 * Solid region: f > iso. Each output loop is a closed polygon with the
 * solid on its left: outer boundaries are counter-clockwise (area > 0),
 * holes are clockwise (area < 0). Saddle cells are resolved with the mean
 * of the four corners. A grid whose border is ≤ iso yields closed loops only.
 */
export type Loop = Float64Array; // x0, y0, x1, y1, …

export interface Grid2D {
  w: number;
  h: number;
  origin: [number, number];
  cell: number;
  data: Float32Array;
}

const EDGE_CORNERS = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 0],
];
const CORNER_EDGES = [
  [3, 0],
  [0, 1],
  [1, 2],
  [2, 3],
];

export function marchingSquares(g: Grid2D, iso: number): Loop[] {
  const { w, h, data } = g;
  const next = new Map<number, number>();
  const point = new Map<number, [number, number]>();
  const cx = [0, 1, 1, 0], cy = [0, 0, 1, 1];
  const val = [0, 0, 0, 0];
  const edgeKey = (i: number, j: number, e: number) => {
    // lattice edges: horizontal (i,j)-(i+1,j) → 2(j·w + i); vertical (i,j)-(i,j+1) → 2(j·w + i) + 1
    if (e === 0) return 2 * (j * w + i);
    if (e === 2) return 2 * ((j + 1) * w + i);
    if (e === 3) return 2 * (j * w + i) + 1;
    return 2 * (j * w + i + 1) + 1;
  };
  const edgePoint = (i: number, j: number, e: number): [number, number] => {
    const [a, b] = EDGE_CORNERS[e];
    let t = (iso - val[a]) / (val[b] - val[a]);
    if (!(t >= 1e-3)) t = 1e-3;
    if (t > 1 - 1e-3) t = 1 - 1e-3;
    const x = i + cx[a] + (cx[b] - cx[a]) * t, y = j + cy[a] + (cy[b] - cy[a]) * t;
    return [g.origin[0] + x * g.cell, g.origin[1] + y * g.cell];
  };
  const seg = (i: number, j: number, ea: number, eb: number, ref: number, refInside: boolean) => {
    let pa = edgePoint(i, j, ea), pb = edgePoint(i, j, eb);
    let ka = edgeKey(i, j, ea), kb = edgeKey(i, j, eb);
    const rx = g.origin[0] + (i + cx[ref]) * g.cell, ry = g.origin[1] + (j + cy[ref]) * g.cell;
    const left = (pb[0] - pa[0]) * (ry - pa[1]) - (pb[1] - pa[1]) * (rx - pa[0]) > 0;
    if (left !== refInside) {
      [pa, pb] = [pb, pa];
      [ka, kb] = [kb, ka];
    }
    point.set(ka, pa);
    point.set(kb, pb);
    next.set(ka, kb);
  };
  for (let j = 0; j < h - 1; j++)
    for (let i = 0; i < w - 1; i++) {
      val[0] = data[j * w + i];
      val[1] = data[j * w + i + 1];
      val[2] = data[(j + 1) * w + i + 1];
      val[3] = data[(j + 1) * w + i];
      const ins = val.map((v) => v > iso);
      const n = ins.filter(Boolean).length;
      if (n === 0 || n === 4) continue;
      if (n === 1 || n === 3) {
        const k = ins.findIndex((x) => x === (n === 1));
        seg(i, j, CORNER_EDGES[k][0], CORNER_EDGES[k][1], k, n === 1);
      } else if (ins[0] === ins[2]) {
        // saddle: corners 0,2 share a state, corners 1,3 the other
        const centre = (val[0] + val[1] + val[2] + val[3]) / 4 > iso;
        const isolated = ins[0] === centre ? [1, 3] : [0, 2];
        for (const k of isolated) seg(i, j, CORNER_EDGES[k][0], CORNER_EDGES[k][1], k, ins[k]);
      } else {
        const crossing = [0, 1, 2, 3].filter((e) => ins[EDGE_CORNERS[e][0]] !== ins[EDGE_CORNERS[e][1]]);
        const ref = ins.findIndex(Boolean);
        seg(i, j, crossing[0], crossing[1], ref, true);
      }
    }
  const loops: Loop[] = [];
  const done = new Set<number>();
  for (const start of next.keys()) {
    if (done.has(start)) continue;
    const pts: number[] = [];
    let k: number | undefined = start;
    while (k !== undefined && !done.has(k)) {
      done.add(k);
      const p = point.get(k)!;
      pts.push(p[0], p[1]);
      k = next.get(k);
    }
    if (pts.length >= 6) loops.push(Float64Array.from(pts));
  }
  return loops;
}

export function loopArea(l: Loop): number {
  let s = 0;
  const n = l.length / 2;
  for (let k = 0; k < n; k++) {
    const j = (k + 1) % n;
    s += l[2 * k] * l[2 * j + 1] - l[2 * j] * l[2 * k + 1];
  }
  return s / 2;
}

export function loopPerimeter(l: Loop): number {
  let s = 0;
  const n = l.length / 2;
  for (let k = 0; k < n; k++) {
    const j = (k + 1) % n;
    s += Math.hypot(l[2 * j] - l[2 * k], l[2 * j + 1] - l[2 * k + 1]);
  }
  return s;
}

export function pointInLoop(l: Loop, x: number, y: number): boolean {
  let inside = false;
  const n = l.length / 2;
  for (let k = 0, j = n - 1; k < n; j = k++) {
    const xi = l[2 * k], yi = l[2 * k + 1], xj = l[2 * j], yj = l[2 * j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export interface Shape2D {
  outer: Loop;
  holes: Loop[];
}

/** Group holes (negative area) under the smallest outer loop containing them. */
export function nestLoops(loops: Loop[]): Shape2D[] {
  const outers = loops.filter((l) => loopArea(l) > 0).map((l) => ({ outer: l, area: loopArea(l), holes: [] as Loop[] }));
  for (const hole of loops.filter((l) => loopArea(l) < 0)) {
    let best: (typeof outers)[number] | null = null;
    for (const o of outers) if (o.area < (best?.area ?? Infinity) && pointInLoop(o.outer, hole[0], hole[1])) best = o;
    best?.holes.push(hole);
  }
  return outers.map(({ outer, holes }) => ({ outer, holes }));
}

/** Net area of a set of loops (outer − holes). */
export function netArea(loops: Loop[]): number {
  return loops.reduce((s, l) => s + loopArea(l), 0);
}
