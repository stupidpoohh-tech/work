import type { EncodedText } from '../encoding/types';
import type { HyperConfig } from '../state/config';
import { DEFAULT_ORDER, PLANES } from './axes';
import type { PlaneId } from './axes';
import { transformPoints4 } from './mat4';
import { buildRaw4, computeStats4, distinctTuples, normalize4 } from './normalize4';
import type { Stats4 } from './normalize4';
import { allocProjection, project4 } from './project4';
import type { ProjectionBuffers, ProjectionResult } from './project4';
import { anglesFromArray, composeRotation, wrapDeg } from './rotation';

/**
 * 4D geometry engine. Owns typed arrays only (no rendering objects).
 *
 *   raw4   (S, C, R, D) per unit            – rebuilt when the encoding changes
 *   base4  normalized coordinates           – rebuilt when normalization changes
 *   rot4   M · base4                        – recomputed every frame from base4
 *   proj   projected xyz + mask + hidden    – recomputed every frame
 *
 * base4 is never modified by rotation, so no error accumulates over time.
 */
export class HyperEngine {
  enc: EncodedText | null = null;
  count = 0;
  raw4: Float64Array = new Float64Array(0);
  ownStats: Stats4 = computeStats4(new Float64Array(0), 0);
  base4: Float64Array = new Float64Array(0);
  rot4: Float64Array = new Float64Array(0);
  proj: ProjectionBuffers = allocProjection(0);
  readonly matrix = new Float64Array(16);
  distinct4 = 0;
  private alt4: Float64Array = new Float64Array(0);
  private altMatrix = new Float64Array(16);

  setEncoding(enc: EncodedText): void {
    this.enc = enc;
    this.count = enc.count;
    this.raw4 = buildRaw4(enc);
    this.ownStats = computeStats4(this.raw4, enc.count);
    this.base4 = new Float64Array(enc.count * 4);
    this.rot4 = new Float64Array(enc.count * 4);
    this.alt4 = new Float64Array(enc.count * 4);
    this.proj = allocProjection(enc.count);
    this.distinct4 = distinctTuples(this.raw4, enc.count);
  }

  /** Statistics actually used: the stored reference, or the current text. */
  stats(h: HyperConfig): Stats4 {
    return h.normalization.reference ?? this.ownStats;
  }

  normalize(h: HyperConfig): void {
    normalize4(this.raw4, this.count, this.stats(h), h.normalization, this.base4);
  }

  /** Rotate base4 with the current angles/order and project. */
  frame(h: HyperConfig, order: readonly PlaneId[] = h.rotation.order): ProjectionResult {
    composeRotation(anglesFromArray(h.rotation.angles), order, this.matrix);
    transformPoints4(this.matrix, this.base4, this.rot4, this.count);
    return project4(this.rot4, this.count, h.projection, this.proj);
  }

  /**
   * Comparison of rotation orders: mean 4D distance between the current
   * result and the result with `other` order (same angles).
   */
  orderDelta(h: HyperConfig, other: readonly PlaneId[] = DEFAULT_ORDER): { mean: number; max: number } {
    composeRotation(anglesFromArray(h.rotation.angles), other, this.altMatrix);
    transformPoints4(this.altMatrix, this.base4, this.alt4, this.count);
    let sum = 0, max = 0;
    for (let i = 0; i < this.count; i++) {
      const j = 4 * i;
      const d = Math.hypot(this.rot4[j] - this.alt4[j], this.rot4[j + 1] - this.alt4[j + 1], this.rot4[j + 2] - this.alt4[j + 2], this.rot4[j + 3] - this.alt4[j + 3]);
      sum += d;
      if (d > max) max = d;
    }
    return { mean: this.count ? sum / this.count : 0, max };
  }
}

/** Advance auto-rotating planes by dt seconds (angles wrapped to [-180, 180)). */
export function advanceRotation(h: HyperConfig, dt: number): boolean {
  let changed = false;
  PLANES.forEach((_, k) => {
    if (!h.rotation.auto[k]) return;
    h.rotation.angles[k] = wrapDeg(h.rotation.angles[k] + h.rotation.speed[k] * h.rotation.multiplier * dt);
    changed = true;
  });
  return changed;
}
