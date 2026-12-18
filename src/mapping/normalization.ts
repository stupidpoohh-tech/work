import type { NormalizationMode } from './types';

export interface ValueRange {
  min: number;
  max: number;
}

export function rangeOf(values: ArrayLike<number>): ValueRange {
  if (values.length === 0) return { min: 0, max: 0 };
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max };
}

/**
 * Normalize a value.
 *  linear: (v − min) / (max − min)                         → [0, 1]
 *  log:    ln(1 + v − min) / ln(1 + max − min)             → [0, 1]
 *  fixed:  v / ref   — does not depend on the data range, so the same value
 *          always produces the same displacement regardless of text length.
 */
export function normalizeValue(v: number, mode: NormalizationMode, range: ValueRange, fixedRef: number): number {
  switch (mode) {
    case 'linear': {
      const span = range.max - range.min;
      return span > 0 ? (v - range.min) / span : 0;
    }
    case 'log': {
      const span = range.max - range.min;
      return span > 0 ? Math.log1p(v - range.min) / Math.log1p(span) : 0;
    }
    case 'fixed':
      return fixedRef !== 0 ? v / fixedRef : 0;
  }
}

export function normalizeArray(
  values: ArrayLike<number>,
  mode: NormalizationMode,
  fixedRef: number,
  out: Float64Array = new Float64Array(values.length),
): Float64Array {
  const range = rangeOf(values);
  for (let i = 0; i < values.length; i++) out[i] = normalizeValue(values[i], mode, range, fixedRef);
  return out;
}
