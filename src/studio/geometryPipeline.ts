import type { EncodedText } from '../encoding/types';
import { encodeText } from '../encoding';
import { computeStructure } from '../mapping';
import { getEasing, interpolatePositions } from '../transformation';
import { HyperEngine } from '../hyper';
import type { Stats4 } from '../hyper/normalize4';
import type { PlaneId } from '../hyper/axes';
import type { ProjectionResult } from '../hyper';
import type { ExperimentConfig } from '../state/config';

/**
 * Phase 1–4 geometry for one text, independent of the main controller.
 * Used by the second view of a comparison: the same shape variables
 * (layout, mapping, t, 4D normalization settings, angles, order, projection)
 * applied to another input. Only the encoding differs.
 */
export class GeometryPipeline {
  enc: EncodedText = encodeText('', { n: 1 });
  private text: string | null = null;
  private n = 0;
  private from: Float32Array = new Float32Array(0);
  private to: Float32Array = new Float32Array(0);
  pos: Float32Array = new Float32Array(0);
  mask: Uint8Array | null = null;
  readonly hyper = new HyperEngine();
  result: ProjectionResult | null = null;

  /** Returns true when the encoding changed. */
  setText(text: string, n: number): boolean {
    if (text === this.text && n === this.n) return false;
    this.text = text;
    this.n = n;
    this.enc = encodeText(text, { n });
    this.hyper.setEncoding(this.enc);
    this.pos = new Float32Array(this.enc.count * 3);
    return true;
  }

  structures(c: ExperimentConfig): void {
    this.from = computeStructure(this.enc, c.transformation.from, c.mapping);
    this.to = computeStructure(this.enc, c.transformation.to, c.mapping);
  }

  /** 4D normalization; `reference` = shared basis (primary statistics) or null for own statistics. */
  normalize(c: ExperimentConfig, reference: Stats4 | null): void {
    const h = { ...c.hyper, normalization: { ...c.hyper.normalization, reference: c.hyper.normalization.reference ?? reference } };
    this.hyper.normalize(h);
  }

  frame(c: ExperimentConfig, order: readonly PlaneId[] = c.hyper.rotation.order): void {
    if (c.mode === 'hyper4d') {
      this.result = this.hyper.frame(c.hyper, order);
      this.pos = this.hyper.proj.pos;
      this.mask = this.result.clipped > 0 ? this.hyper.proj.mask : null;
    } else {
      if (this.pos.length !== this.enc.count * 3 || this.pos === this.hyper.proj.pos) this.pos = new Float32Array(this.enc.count * 3);
      interpolatePositions(this.from, this.to, c.transformation.t, this.pos, getEasing(c.transformation.easing));
      this.mask = null;
      this.result = null;
    }
  }
}
