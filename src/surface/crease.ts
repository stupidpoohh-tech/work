import type { EncodedText } from '../encoding/types';

/**
 * Crease pattern from the text (pure, CPU).
 *
 * The sheet is a square of side 1 in its own (u, v) frame; creases are
 * straight lines u = position, perpendicular to the fold direction. Folding
 * is a rigid accordion: panel k is rotated about crease k by the
 * accumulated angle Σ θ₀…θk. Positions and signed angles come from the data:
 *
 *  segment rule (K = crease count):
 *    the unit sequence is cut into K + 1 equal segments;
 *    panel width   ∝ 1 + (new identities in the segment)          → crease positions
 *    repeat ratio  r_k = (units with C > 1 in segment k) / |segment k|
 *    θ_k = foldAngle · (r_k − r̄) / max|r − r̄|   (mountain > 0, valley < 0)
 *
 *  recurrence rule:
 *    candidates are recurrence pairs (prev[i], i); the K pairs with the
 *    largest R are chosen (ties → smaller index). Crease at the pair's
 *    midpoint ((prev[i] + i) / 2) / n; θ = foldAngle · R / Rmax, sign
 *    alternating with S parity (odd S → mountain).
 */
export type CreaseRule = 'segment' | 'recurrence';

export interface Crease {
  /** Position along u in [0, 1]. */
  position: number;
  /** Signed fold angle in degrees. */
  angle: number;
}

export const MAX_CREASES = 64;

export function computeCreases(enc: EncodedText, rule: CreaseRule, count: number, foldAngle: number): Crease[] {
  const n = enc.count;
  const K = Math.max(0, Math.min(MAX_CREASES, Math.floor(count)));
  if (n < 2 || K === 0) return [];
  if (rule === 'segment') {
    const segs = Math.min(K + 1, n);
    const widths: number[] = [];
    const ratios: number[] = [];
    for (let s = 0; s < segs; s++) {
      const a = Math.floor((s * n) / segs), b = Math.floor(((s + 1) * n) / segs);
      let fresh = 0, rep = 0;
      for (let i = a; i < b; i++) {
        if (enc.C[i] === 1) fresh++;
        else rep++;
      }
      widths.push(1 + fresh);
      ratios.push(b > a ? rep / (b - a) : 0);
    }
    const total = widths.reduce((x, y) => x + y, 0);
    const mean = ratios.reduce((x, y) => x + y, 0) / ratios.length;
    const dev = Math.max(1e-9, ...ratios.map((r) => Math.abs(r - mean)));
    const out: Crease[] = [];
    let acc = 0;
    for (let s = 0; s < segs - 1; s++) {
      acc += widths[s];
      out.push({ position: acc / total, angle: (foldAngle * (ratios[s + 1] - mean)) / dev });
    }
    return out;
  }
  const pairs: { i: number; r: number }[] = [];
  for (let i = 0; i < n; i++) if (enc.prev[i] >= 0) pairs.push({ i, r: enc.R[i] });
  pairs.sort((a, b) => b.r - a.r || a.i - b.i);
  const chosen = pairs.slice(0, K);
  const rmax = Math.max(1, ...chosen.map((p) => p.r));
  return chosen
    .map(({ i, r }) => ({
      position: (enc.prev[i] + i) / 2 / Math.max(1, n - 1),
      angle: ((enc.S[i] % 2 === 1 ? 1 : -1) * foldAngle * r) / rmax,
    }))
    .sort((a, b) => a.position - b.position);
}

/**
 * Fold a point of the flat sheet (CPU reference of the vertex shader).
 * u ∈ [0,1] across the creases. Returns folded (u', z) and the panel angle.
 */
export function foldPoint(u: number, creases: readonly Crease[], progress: number): { u: number; z: number; alpha: number } {
  let x = 0, z = 0, alpha = 0, last = 0;
  for (const c of creases) {
    if (c.position > u) break;
    const len = c.position - last;
    x += len * Math.cos(alpha);
    z += len * Math.sin(alpha);
    alpha += (c.angle * Math.PI / 180) * progress;
    last = c.position;
  }
  const len = u - last;
  return { u: x + len * Math.cos(alpha), z: z + len * Math.sin(alpha), alpha };
}
