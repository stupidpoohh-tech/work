import type { EncodedText } from '../encoding/types';

/**
 * 4D geometry: raw encoding coordinates and their normalized form.
 * Raw values (S, C, R, D) are kept untouched; normalized coordinates are a
 * separate array derived from them.
 */
export type Normalization4 = 'raw' | 'minmax' | 'log' | 'standard' | 'fixed';
export type Center4 = 'none' | 'mid' | 'mean';

export interface AxisStats {
  min: number;
  max: number;
  mean: number;
  std: number;
}

/** Per-axis statistics of a text; can be stored and reused as a shared reference. */
export type Stats4 = [AxisStats, AxisStats, AxisStats, AxisStats];

export interface Normalize4Settings {
  mode: Normalization4;
  center: Center4;
  /** Divisor per axis for fixed scale (value / ref). */
  fixedRef: [number, number, number, number];
  /** Added after centering ("center shift"). */
  offset: [number, number, number, number];
  /** Per-axis scale. */
  scale: [number, number, number, number];
  /** Per-axis influence (0 removes the axis from the structure). */
  weight: [number, number, number, number];
}

/** Packed raw coordinates P = (S, C, R, D), length 4·count. */
export function buildRaw4(enc: EncodedText): Float64Array {
  const out = new Float64Array(enc.count * 4);
  for (let i = 0; i < enc.count; i++) {
    out[4 * i] = enc.S[i];
    out[4 * i + 1] = enc.C[i];
    out[4 * i + 2] = enc.R[i];
    out[4 * i + 3] = enc.D[i];
  }
  return out;
}

export function computeStats4(raw: Float64Array, count: number): Stats4 {
  const stats = [0, 1, 2, 3].map((k) => {
    if (count === 0) return { min: 0, max: 0, mean: 0, std: 0 };
    let min = Infinity, max = -Infinity, sum = 0;
    for (let i = 0; i < count; i++) {
      const v = raw[4 * i + k];
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
    }
    const mean = sum / count;
    let ss = 0;
    for (let i = 0; i < count; i++) ss += (raw[4 * i + k] - mean) ** 2;
    return { min, max, mean, std: Math.sqrt(ss / count) };
  });
  return stats as Stats4;
}

/** Normalize one value. Never divides by zero: a constant axis maps to 0. */
export function normalizeAxisValue(v: number, mode: Normalization4, st: AxisStats, fixedRef: number): number {
  switch (mode) {
    case 'raw':
      return v;
    case 'minmax': {
      const span = st.max - st.min;
      return span > 0 ? (v - st.min) / span : 0;
    }
    case 'log': {
      const span = st.max - st.min;
      if (!(span > 0)) return 0;
      const x = v - st.min; // may be negative when a shared reference is used
      return (Math.sign(x) * Math.log1p(Math.abs(x))) / Math.log1p(span);
    }
    case 'standard':
      return st.std > 0 ? (v - st.mean) / st.std : 0;
    case 'fixed':
      return fixedRef !== 0 && Number.isFinite(fixedRef) ? v / fixedRef : 0;
  }
}

/** Center of the normalized axis (subtracted when centering is enabled). */
export function axisCenter(mode: Normalization4, center: Center4, st: AxisStats, fixedRef: number): number {
  if (center === 'none') return 0;
  if (center === 'mean') return normalizeAxisValue(st.mean, mode, st, fixedRef);
  return (normalizeAxisValue(st.min, mode, st, fixedRef) + normalizeAxisValue(st.max, mode, st, fixedRef)) / 2;
}

/**
 * Normalized 4D coordinates:
 *   p_k = (norm_k(v_k) − center_k + offset_k) · scale_k · weight_k
 * `stats` is either the text's own statistics or a stored reference, so
 * several texts can be compared on one normalization basis.
 */
export function normalize4(
  raw: Float64Array,
  count: number,
  stats: Stats4,
  s: Normalize4Settings,
  out: Float64Array = new Float64Array(count * 4),
): Float64Array {
  for (let k = 0; k < 4; k++) {
    const st = stats[k];
    const ref = s.fixedRef[k];
    const c = axisCenter(s.mode, s.center, st, ref);
    const mul = s.scale[k] * s.weight[k];
    const off = s.offset[k];
    for (let i = 0; i < count; i++) {
      const v = (normalizeAxisValue(raw[4 * i + k], s.mode, st, ref) - c + off) * mul;
      out[4 * i + k] = Number.isFinite(v) ? v : 0;
    }
  }
  return out;
}

/** Number of distinct raw 4D tuples. */
export function distinctTuples(raw: Float64Array, count: number): number {
  const set = new Set<string>();
  for (let i = 0; i < count; i++) set.add(`${raw[4 * i]},${raw[4 * i + 1]},${raw[4 * i + 2]},${raw[4 * i + 3]}`);
  return set.size;
}
