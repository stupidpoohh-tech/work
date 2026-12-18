import { MeshBuilder } from './mesh';
import type { Mesh } from './mesh';
import type { Crease } from '../surface/crease';
import { foldPoint } from '../surface/crease';

/**
 * Physical surfaces (Phase 6 §6): the Phase 5 shader deformations evaluated
 * on the CPU with the same formulas, as real vertices.
 */

/**
 * Bilinear sample of a res×res texture at uv, exactly like GPU LINEAR
 * filtering with clamp-to-edge (texel centres at (i + ½) / res).
 */
export function sampleLinear(tex: Float32Array, res: number, u: number, v: number): number {
  const fx = Math.min(res - 1, Math.max(0, u * res - 0.5)), fy = Math.min(res - 1, Math.max(0, v * res - 0.5));
  const x0 = Math.min(res - 2, Math.floor(fx)), y0 = Math.min(res - 2, Math.floor(fy));
  const tx = fx - x0, ty = fy - y0;
  const a = tex[y0 * res + x0], b = tex[y0 * res + x0 + 1], c = tex[(y0 + 1) * res + x0], d = tex[(y0 + 1) * res + x0 + 1];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

export interface ReliefParams {
  size: number;
  segments: number;
  /** z = height · size · progress · h(u, v) — identical to the Phase 5 vertex shader. */
  height: number;
  progress: number;
  invert: boolean;
  /** Thickness below z = 0 as a fraction of size; 0 = open single sheet. */
  thickness: number;
}

/** Relief: top = height field, bottom plane at −thickness, side walls → closed solid. */
export function reliefMesh(h: Float32Array, res: number, p: ReliefParams): Mesh {
  const N = Math.max(1, Math.floor(p.segments));
  const b = new MeshBuilder((N + 1) * (N + 1) * 2 + 8, N * N * 4 + 8 * N);
  const k = p.height * p.size * Math.min(1, Math.max(0, p.progress));
  const top = new Int32Array((N + 1) * (N + 1));
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
    const u = i / N, v = j / N;
    let s = sampleLinear(h, res, u, v);
    if (p.invert) s = 1 - s;
    top[j * (N + 1) + i] = b.vertex((u - 0.5) * p.size, (v - 0.5) * p.size, k * s);
  }
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const a = top[j * (N + 1) + i], c = top[j * (N + 1) + i + 1], d = top[(j + 1) * (N + 1) + i + 1], e = top[(j + 1) * (N + 1) + i];
    b.quad(a, c, d, e);
  }
  if (!(p.thickness > 0)) return b.build();
  const zb = -p.thickness * p.size;
  const bot = new Int32Array((N + 1) * (N + 1));
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) bot[j * (N + 1) + i] = b.vertex((i / N - 0.5) * p.size, (j / N - 0.5) * p.size, zb);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const a = bot[j * (N + 1) + i], c = bot[j * (N + 1) + i + 1], d = bot[(j + 1) * (N + 1) + i + 1], e = bot[(j + 1) * (N + 1) + i];
    b.quad(a, e, d, c);
  }
  // side walls along the border, counter-clockwise seen from +z
  const ring: number[] = [];
  for (let i = 0; i < N; i++) ring.push(i);
  for (let j = 0; j < N; j++) ring.push(j * (N + 1) + N);
  for (let i = N; i > 0; i--) ring.push(N * (N + 1) + i);
  for (let j = N; j > 0; j--) ring.push(j * (N + 1));
  for (let q = 0; q < ring.length; q++) {
    const s = ring[q], t = ring[(q + 1) % ring.length];
    b.quad(bot[s], bot[t], top[t], top[s]);
  }
  return b.build();
}

export interface CreaseGeoParams {
  size: number;
  directionDeg: number;
  progress: number;
  thickness: number;
}

/**
 * Crease: exact rigid fold of the square sheet. The sheet is cut along the
 * crease lines into planar panels (convex polygons), each folded with the
 * same map as the Phase 5 vertex shader:
 *   u = (p·d) / L + ½,  L = size (|d_x| + |d_y|),  w = p·d⊥
 *   (x', z', α) = fold(u)        world = d (x' − ½) L + d⊥ w + ẑ z' L
 * Crease vertices are shared by both panels, so the fold is watertight.
 * With thickness the lower face is offset along the panel normals; at a
 * crease the offset follows the bisector (length t / cos(Δα/2)), so every
 * panel stays a planar slab. Self-intersection is not prevented.
 */
export function creaseMesh(creasesIn: readonly Crease[], p: CreaseGeoParams): Mesh {
  // merge creases at the same position (their angles add, as in the shader loop)
  const creases: Crease[] = [];
  for (const c of creasesIn) {
    const last = creases[creases.length - 1];
    if (last && Math.abs(last.position - c.position) < 1e-9) last.angle += c.angle;
    else creases.push({ ...c });
  }
  const phi = (p.directionDeg * Math.PI) / 180;
  const d = [Math.cos(phi), Math.sin(phi)], dp = [-d[1], d[0]];
  const L = p.size * (Math.abs(d[0]) + Math.abs(d[1]));
  const prog = Math.min(1, Math.max(0, p.progress));
  const uOf = (x: number, y: number) => (x * d[0] + y * d[1]) / L + 0.5;
  const half = p.size / 2;
  const square: [number, number][] = [
    [-half, -half],
    [half, -half],
    [half, half],
    [-half, half],
  ];
  const clip = (poly: [number, number][], c: number, keepAbove: boolean) => {
    const out: [number, number][] = [];
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k], b = poly[(k + 1) % poly.length];
      const ua = uOf(...a) - c, ub = uOf(...b) - c;
      const ina = keepAbove ? ua >= 0 : ua <= 0, inb = keepAbove ? ub >= 0 : ub <= 0;
      if (ina) out.push(a);
      if (ina !== inb) {
        const t = ua / (ua - ub);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    return out;
  };
  const cuts = [0, ...creases.map((c) => c.position).filter((c) => c > 0 && c < 1), 1];
  const b = new MeshBuilder(256, 512);
  const vmap = new Map<string, { top: number; bot: number }>();
  const panelAlpha = (u: number) => foldPoint(u, creases, prog).alpha;
  const normalAt = (alpha: number) => {
    const tu = [d[0] * Math.cos(alpha), d[1] * Math.cos(alpha), Math.sin(alpha)];
    const tw = [dp[0], dp[1], 0];
    return [tu[1] * tw[2] - tu[2] * tw[1], tu[2] * tw[0] - tu[0] * tw[2], tu[0] * tw[1] - tu[1] * tw[0]];
  };
  const place = (x: number, y: number): [number, number, number] => {
    const u = uOf(x, y), w = x * dp[0] + y * dp[1];
    const f = foldPoint(u, creases, prog);
    return [d[0] * (f.u - 0.5) * L + dp[0] * w, d[1] * (f.u - 0.5) * L + dp[1] * w, f.z * L];
  };
  const T = p.thickness * p.size;
  const vertex = (x: number, y: number, ci: number | null) => {
    const key = `${Math.round(x * 1e6)},${Math.round(y * 1e6)}`;
    let v = vmap.get(key);
    if (v) return v;
    const P = place(x, y);
    const top = b.vertex(...P);
    let bot = -1;
    if (T > 0) {
      const u = uOf(x, y);
      let n: number[];
      let len = T;
      if (ci !== null) {
        // on a crease: bisector of the two panel normals
        const a0 = panelAlpha(u - 1e-9), a1 = panelAlpha(u + 1e-9);
        const n0 = normalAt(a0), n1 = normalAt(a1);
        n = [n0[0] + n1[0], n0[1] + n1[1], n0[2] + n1[2]];
        const l = Math.hypot(n[0], n[1], n[2]) || 1;
        n = n.map((q) => q / l);
        len = T / Math.max(0.2, Math.cos((a1 - a0) / 2));
      } else n = normalAt(panelAlpha(u));
      bot = b.vertex(P[0] - n[0] * len, P[1] - n[1] * len, P[2] - n[2] * len);
    }
    v = { top, bot };
    vmap.set(key, v);
    return v;
  };
  const boundary: { a: { top: number; bot: number }; b: { top: number; bot: number } }[] = [];
  for (let k = 0; k + 1 < cuts.length; k++) {
    let poly = clip(square, cuts[k], true);
    poly = clip(poly, cuts[k + 1], false);
    if (poly.length < 3) continue;
    const vs = poly.map(([x, y]) => {
      const u = uOf(x, y);
      const onCrease = (k > 0 && Math.abs(u - cuts[k]) < 1e-9) || (k + 2 < cuts.length && Math.abs(u - cuts[k + 1]) < 1e-9);
      return vertex(x, y, onCrease ? k : null);
    });
    for (let q = 1; q + 1 < vs.length; q++) {
      b.tri(vs[0].top, vs[q].top, vs[q + 1].top);
      if (T > 0) b.tri(vs[0].bot, vs[q + 1].bot, vs[q].bot);
    }
    // sheet border edges of this panel (not on a crease line)
    for (let q = 0; q < poly.length; q++) {
      const a = poly[q], c = poly[(q + 1) % poly.length];
      const ua = uOf(...a), uc = uOf(...c);
      const alongCrease = Math.abs(ua - uc) < 1e-9 && ((k > 0 && Math.abs(ua - cuts[k]) < 1e-9) || (k + 2 < cuts.length && Math.abs(ua - cuts[k + 1]) < 1e-9));
      if (!alongCrease) boundary.push({ a: vs[q], b: vs[(q + 1) % vs.length] });
    }
  }
  if (T > 0) for (const e of boundary) b.quad(e.a.bot, e.b.bot, e.b.top, e.a.top);
  return b.build();
}
