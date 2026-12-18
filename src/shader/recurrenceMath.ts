/**
 * Recurrence matrix (CPU reference; the GPU shader implements the same rule).
 *
 * Only identity is used — never meaning or glyph shape. Spaces, punctuation
 * and line breaks are units like any other.
 *
 *   full      M(i,j) = 1 ⇔ S[i] = S[j]
 *   previous  M(i,j) = 1 ⇔ j = prev[i]  or  i = prev[j]        (direct recurrence only)
 *   interval  M(i,j) = 1 ⇔ S[i] = S[j]  and  rmin ≤ |i − j| ≤ rmax
 *   ngram     M(i,j) = 1 ⇔ S[i+k] = S[j+k] for k = 0 … L−1  (both windows inside the text)
 *
 * The full matrix is never stored: cells are evaluated on demand.
 */
export type RecurrenceRelation = 'full' | 'previous' | 'interval' | 'ngram';

export interface RecurrenceParams {
  relation: RecurrenceRelation;
  intervalMin: number;
  intervalMax: number;
  ngram: number;
}

export function cell(S: ArrayLike<number>, prev: ArrayLike<number>, n: number, i: number, j: number, p: RecurrenceParams): number {
  if (i < 0 || j < 0 || i >= n || j >= n) return 0;
  switch (p.relation) {
    case 'full':
      return S[i] === S[j] ? 1 : 0;
    case 'previous':
      return prev[i] === j || prev[j] === i ? 1 : 0;
    case 'interval': {
      const d = Math.abs(i - j);
      return S[i] === S[j] && d >= p.intervalMin && d <= p.intervalMax ? 1 : 0;
    }
    case 'ngram': {
      const L = Math.max(1, Math.floor(p.ngram));
      if (i + L > n || j + L > n) return 0;
      for (let k = 0; k < L; k++) if (S[i + k] !== S[j + k]) return 0;
      return 1;
    }
  }
}

export interface MatrixWindow {
  i0: number;
  j0: number;
  /** Cells covered along each side. */
  span: number;
}

/** Samples per side used when one output pixel covers more than one cell. */
export const MAX_BLOCK_SAMPLES = 16;

export interface Aggregation {
  /** Cells per output pixel along each side. */
  cellsPerPixel: number;
  /** Samples per side evaluated per pixel. */
  samples: number;
  exact: boolean;
  description: string;
}

/** How a window of `span` cells is reduced to `pixels` output pixels. */
export function aggregationFor(span: number, pixels: number): Aggregation {
  const c = span / Math.max(1, pixels);
  if (c <= 1) return { cellsPerPixel: c, samples: 1, exact: true, description: `${c.toFixed(3)} cells/px · nearest cell (exact)` };
  const k = Math.min(MAX_BLOCK_SAMPLES, Math.ceil(c));
  const exact = k >= c && Number.isInteger(c);
  return {
    cellsPerPixel: c,
    samples: k,
    exact,
    description: exact
      ? `${c.toFixed(2)}×${c.toFixed(2)} cells/px · mean of all cells`
      : `${c.toFixed(2)}×${c.toFixed(2)} cells/px · mean of ${k}×${k} evenly spaced cells`,
  };
}

/**
 * Value of output pixel (x, y) of a res×res rendering of the window:
 * mean of k×k cells sampled at evenly spaced positions inside the pixel's
 * cell block (all cells when k ≥ cells per pixel). Row y = 0 is j0.
 */
export function pixelValue(
  S: ArrayLike<number>, prev: ArrayLike<number>, n: number, w: MatrixWindow, res: number, x: number, y: number, p: RecurrenceParams,
): number {
  const c = w.span / res;
  if (c <= 1) {
    const i = Math.floor(w.i0 + (x + 0.5) * c);
    const j = Math.floor(w.j0 + (y + 0.5) * c);
    return cell(S, prev, n, i, j, p);
  }
  const k = Math.min(MAX_BLOCK_SAMPLES, Math.ceil(c));
  let sum = 0;
  for (let a = 0; a < k; a++) {
    for (let b = 0; b < k; b++) {
      const i = Math.floor(w.i0 + (x + (a + 0.5) / k) * c);
      const j = Math.floor(w.j0 + (y + (b + 0.5) / k) * c);
      sum += cell(S, prev, n, i, j, p);
    }
  }
  return sum / (k * k);
}

export function matrixCPU(S: ArrayLike<number>, prev: ArrayLike<number>, n: number, w: MatrixWindow, res: number, p: RecurrenceParams): Float32Array {
  const out = new Float32Array(res * res);
  for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) out[y * res + x] = pixelValue(S, prev, n, w, res, x, y, p);
  return out;
}

export function fullWindow(n: number): MatrixWindow {
  return { i0: 0, j0: 0, span: Math.max(1, n) };
}
