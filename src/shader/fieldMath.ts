/**
 * Density field mathematics (CPU reference).
 *
 * The GPU engine implements exactly these formulas; this module is the
 * reference used by tests, by the CPU fallback and by comparison metrics.
 *
 * Domain: a square in the chosen projection plane, centre (cx, cy), half
 * size s. A point (a, b) maps to pixel coordinates
 *   px = ((a − cx) / (2s) + ½) · res,   py = ((b − cy) / (2s) + ½) · res
 * Kernel (compact biweight), h = kernelRadius · res pixels:
 *   K(d) = strength · (1 − (d/h)²)²   for d < h, else 0
 * Raw density at pixel centre p:  ρ(p) = Σᵢ K(|p − pxᵢ|)   (accumulated, not alpha-composited)
 */
export type DensityScale = 'linear' | 'log';
export type FieldNormalization = 'auto' | 'fixed';

export interface FieldDomain {
  cx: number;
  cy: number;
  half: number;
}

export interface DensityParams {
  resolution: number;
  /** Kernel radius as a fraction of the domain width. */
  radius: number;
  strength: number;
}

export interface ToneParams {
  scale: DensityScale;
  normalization: FieldNormalization;
  /** Reference density for fixed normalization (shared across texts). */
  reference: number;
  /** Exposure in stops: v · 2^exposure. */
  exposure: number;
  /** Contrast around ½. */
  contrast: number;
  /** Values below the threshold become 0. */
  threshold: number;
}

export function kernel(d: number, h: number, strength: number): number {
  if (!(h > 0) || d >= h) return 0;
  const q = 1 - (d * d) / (h * h);
  return strength * q * q;
}

/** Plane coordinates (a, b) of packed xyz positions for a projection plane. */
export function planeAxes(plane: 'XY' | 'XZ' | 'ZY'): [number, number] {
  return plane === 'XY' ? [0, 1] : plane === 'XZ' ? [0, 2] : [2, 1];
}

/** Square domain covering the masked points, padded by `padding` (fraction). */
export function autoDomain(pos: ArrayLike<number>, mask: ArrayLike<number> | null, count: number, plane: 'XY' | 'XZ' | 'ZY', padding: number): FieldDomain {
  const [ia, ib] = planeAxes(plane);
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
  for (let i = 0; i < count; i++) {
    if (mask && !mask[i]) continue;
    const a = pos[3 * i + ia], b = pos[3 * i + ib];
    if (a < a0) a0 = a;
    if (a > a1) a1 = a;
    if (b < b0) b0 = b;
    if (b > b1) b1 = b;
  }
  if (a0 === Infinity) return { cx: 0, cy: 0, half: 1 };
  const half = Math.max(a1 - a0, b1 - b0, 1e-6) / 2 * (1 + padding);
  return { cx: (a0 + a1) / 2, cy: (b0 + b1) / 2, half };
}

/** Raw density field on the CPU (row-major, row 0 = bottom, length res²). */
export function densityCPU(
  pos: ArrayLike<number>,
  mask: ArrayLike<number> | null,
  count: number,
  plane: 'XY' | 'XZ' | 'ZY',
  dom: FieldDomain,
  p: DensityParams,
  out: Float32Array = new Float32Array(p.resolution * p.resolution),
): Float32Array {
  const res = p.resolution;
  const h = p.radius * res;
  const [ia, ib] = planeAxes(plane);
  out.fill(0);
  for (let i = 0; i < count; i++) {
    if (mask && !mask[i]) continue;
    const px = ((pos[3 * i + ia] - dom.cx) / (2 * dom.half) + 0.5) * res;
    const py = ((pos[3 * i + ib] - dom.cy) / (2 * dom.half) + 0.5) * res;
    const x0 = Math.max(0, Math.floor(px - h)), x1 = Math.min(res - 1, Math.ceil(px + h));
    const y0 = Math.max(0, Math.floor(py - h)), y1 = Math.min(res - 1, Math.ceil(py + h));
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - py;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - px;
        const k = kernel(Math.hypot(dx, dy), h, p.strength);
        if (k > 0) out[y * res + x] += k;
      }
    }
  }
  return out;
}

/**
 * Tone mapping from a raw field value to [0, 1] (same formula in GLSL).
 *   auto  : ref = max of the current field
 *   fixed : ref = stored reference (identical basis for several texts)
 *   linear: v = ρ / ref           log: v = ln(1 + ρ) / ln(1 + ref)
 *   v ← v · 2^exposure;  v ← (v − ½) · contrast + ½;  clamp;  v < threshold → 0
 */
export function toneValue(raw: number, max: number, t: ToneParams): number {
  const ref = t.normalization === 'auto' ? max : t.reference;
  let v = 0;
  if (ref > 0) v = t.scale === 'linear' ? raw / ref : Math.log1p(Math.max(0, raw)) / Math.log1p(ref);
  v *= Math.pow(2, t.exposure);
  v = (v - 0.5) * t.contrast + 0.5;
  v = Math.min(1, Math.max(0, v));
  return v < t.threshold ? 0 : v;
}

export function maxOf(a: ArrayLike<number>): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i];
  return m;
}
