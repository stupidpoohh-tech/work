import type { Mesh } from './mesh';
import { loopArea, loopPerimeter, pointInLoop } from './contours2d';
import type { Loop } from './contours2d';

/**
 * Geometric section (Phase 6 §7): exact intersection of the triangle mesh
 * with a plane {x : n·(x − o) = 0}. Plane coordinates (s, t) along u, v with
 * u × v = n.
 *
 * Every crossing triangle contributes one segment between the points where
 * two of its edges cross the plane (vertices with n·(x − o) ≥ 0 count as
 * above). Points are identified by their mesh edge, so segments chain into
 * loops. Segment direction d = n × N (N: outward triangle normal) keeps the
 * material on the left: outer contours come out counter-clockwise and
 * cavities clockwise, so the signed areas sum to the material area.
 */
export interface SectionPlane {
  origin: [number, number, number];
  normal: [number, number, number];
  u: [number, number, number];
  v: [number, number, number];
}

export interface SectionResult {
  loops: Loop[];
  /** Loops that did not close (open meshes). */
  open: number;
  outer: number;
  holes: number;
  /** Σ signed areas = material area (meaningful for closed meshes). */
  area: number;
  perimeter: number;
}

const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function sliceMesh(m: Mesh, pl: SectionPlane): SectionResult {
  const P = m.positions, I = m.indices;
  const V = P.length / 3;
  const dist = new Float64Array(V);
  for (let v = 0; v < V; v++) dist[v] = (P[3 * v] - pl.origin[0]) * pl.normal[0] + (P[3 * v + 1] - pl.origin[1]) * pl.normal[1] + (P[3 * v + 2] - pl.origin[2]) * pl.normal[2];
  const next = new Map<number, number>();
  const pt = new Map<number, [number, number]>();
  const cross = (a: number, b: number): [number, number, number] => {
    const t = dist[a] / (dist[a] - dist[b]);
    return [P[3 * a] + (P[3 * b] - P[3 * a]) * t, P[3 * a + 1] + (P[3 * b + 1] - P[3 * a + 1]) * t, P[3 * a + 2] + (P[3 * b + 2] - P[3 * a + 2]) * t];
  };
  const to2 = (x: [number, number, number]): [number, number] => {
    const d = [x[0] - pl.origin[0], x[1] - pl.origin[1], x[2] - pl.origin[2]];
    return [dot(d, pl.u), dot(d, pl.v)];
  };
  for (let f = 0; f < I.length; f += 3) {
    const t = [I[f], I[f + 1], I[f + 2]];
    const up = t.map((v) => dist[v] >= 0);
    if (up[0] === up[1] && up[1] === up[2]) continue;
    const pts: { key: number; p: [number, number, number] }[] = [];
    for (let e = 0; e < 3; e++) {
      const a = t[e], b = t[(e + 1) % 3];
      if (up[e] === up[(e + 1) % 3]) continue;
      pts.push({ key: a < b ? a * V + b : b * V + a, p: cross(a, b) });
    }
    if (pts.length !== 2) continue;
    // outward normal of the triangle
    const A = t.map((v) => [P[3 * v], P[3 * v + 1], P[3 * v + 2]]);
    const ux = A[1][0] - A[0][0], uy = A[1][1] - A[0][1], uz = A[1][2] - A[0][2];
    const vx = A[2][0] - A[0][0], vy = A[2][1] - A[0][1], vz = A[2][2] - A[0][2];
    const N = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const n = pl.normal;
    const d = [n[1] * N[2] - n[2] * N[1], n[2] * N[0] - n[0] * N[2], n[0] * N[1] - n[1] * N[0]];
    let [s0, s1] = pts;
    const seg = [s1.p[0] - s0.p[0], s1.p[1] - s0.p[1], s1.p[2] - s0.p[2]];
    if (dot(seg, d) < 0) [s0, s1] = [s1, s0];
    pt.set(s0.key, to2(s0.p));
    pt.set(s1.key, to2(s1.p));
    next.set(s0.key, s1.key);
  }
  const loops: Loop[] = [];
  const done = new Set<number>();
  let open = 0;
  for (const start of next.keys()) {
    if (done.has(start)) continue;
    const xs: number[] = [];
    let k: number | undefined = start;
    while (k !== undefined && !done.has(k)) {
      done.add(k);
      const p = pt.get(k)!;
      xs.push(p[0], p[1]);
      k = next.get(k);
    }
    if (k !== start) open++;
    if (xs.length >= 6) loops.push(Float64Array.from(xs));
  }
  let area = 0, perimeter = 0, outer = 0, holes = 0;
  for (const l of loops) {
    const a = loopArea(l);
    area += a;
    perimeter += loopPerimeter(l);
    if (a > 0) outer++;
    else holes++;
  }
  return { loops, open, outer, holes, area, perimeter };
}

/** Plane through `center` perpendicular to axis x/y/z, offset and tilted (degrees about u). */
export function sectionPlane(axis: 'x' | 'y' | 'z', center: readonly number[], offset: number, tiltDeg: number): SectionPlane {
  const base: Record<'x' | 'y' | 'z', number[][]> = {
    x: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    y: [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
    z: [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
  };
  const [n0, u, v0] = base[axis];
  const t = (tiltDeg * Math.PI) / 180;
  // rotate n and v about u
  const n = n0.map((x, k) => x * Math.cos(t) + v0[k] * Math.sin(t));
  const v = v0.map((x, k) => x * Math.cos(t) - n0[k] * Math.sin(t));
  const origin = center.map((c, k) => c + n[k] * offset) as [number, number, number];
  return { origin, normal: n as [number, number, number], u: u as [number, number, number], v: v as [number, number, number] };
}

export { pointInLoop };
