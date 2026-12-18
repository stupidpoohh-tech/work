/**
 * Coincidence measurement for the information-loss inspector.
 *
 * Points are quantized to cells of size `tolerance` (in the space where they
 * are measured). A cell holding ≥ 2 points is a coincidence. This is a
 * spatial measurement only — not an information-theoretic loss measure.
 */
export interface OverlapResult {
  tolerance: number;
  measured: number;
  /** Occupied cells. */
  cells: number;
  /** Points that share their cell with at least one other point. */
  overlapping: number;
  /** Cells containing ≥ 2 points. */
  sharedCells: number;
}

export function measureOverlap(
  pos: ArrayLike<number>,
  mask: ArrayLike<number> | null,
  count: number,
  dims: 2 | 3,
  tolerance: number,
): OverlapResult {
  const tol = tolerance > 0 && Number.isFinite(tolerance) ? tolerance : 1e-6;
  const cells = new Map<string, number>();
  let measured = 0;
  for (let i = 0; i < count; i++) {
    if (mask && !mask[i]) continue;
    measured++;
    const x = Math.round(pos[3 * i] / tol);
    const y = Math.round(pos[3 * i + 1] / tol);
    const key = dims === 2 ? `${x},${y}` : `${x},${y},${Math.round(pos[3 * i + 2] / tol)}`;
    cells.set(key, (cells.get(key) ?? 0) + 1);
  }
  let overlapping = 0;
  let sharedCells = 0;
  for (const c of cells.values()) {
    if (c > 1) {
      overlapping += c;
      sharedCells++;
    }
  }
  return { tolerance: tol, measured, cells: cells.size, overlapping, sharedCells };
}

/** Units in the same cell as unit `i` (including i). */
export function coincidentWith(
  pos: ArrayLike<number>,
  mask: ArrayLike<number> | null,
  count: number,
  dims: 2 | 3,
  tolerance: number,
  i: number,
): number[] {
  const tol = tolerance > 0 ? tolerance : 1e-6;
  const q = (j: number, c: number) => Math.round(pos[3 * j + c] / tol);
  const x = q(i, 0), y = q(i, 1), z = q(i, 2);
  const out: number[] = [];
  for (let j = 0; j < count; j++) {
    if (mask && !mask[j]) continue;
    if (q(j, 0) === x && q(j, 1) === y && (dims === 2 || q(j, 2) === z)) out.push(j);
  }
  return out;
}
