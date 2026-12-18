/**
 * Encoding data model.
 *
 * The encoding is a pure, renderer-independent table: one row per observation
 * unit. Every downstream engine (mapping, transformation, rendering, export)
 * reads from this structure and never mutates it.
 */

/** Encoding value fields attached to every unit. */
export type EncodingField = 'index' | 'S' | 'C' | 'R' | 'D';

export const ENCODING_FIELDS: readonly EncodingField[] = ['index', 'S', 'C', 'R', 'D'];

export interface EncodingOptions {
  /**
   * Observation unit length. N=1 means each character is a unit.
   * N>1 uses a sliding window of N consecutive characters; the unit at
   * position i covers characters [i, i+N).
   */
  n: number;
}

export interface EncodedText {
  /** Text exactly as provided (before normalization). */
  readonly raw: string;
  /** NFC-normalized text — the canonical source for all positions. */
  readonly source: string;
  /** Characters of `source` (one entry per Unicode code point after NFC). */
  readonly chars: readonly string[];
  /** Observation unit length. */
  readonly n: number;
  /** Number of units. For N=1 this equals chars.length. */
  readonly count: number;
  /** Unit strings (N consecutive characters). */
  readonly units: readonly string[];
  /** Start position of each unit in `chars`. */
  readonly index: Int32Array;
  /** Order of first appearance of the unit's identity (1-based). */
  readonly S: Int32Array;
  /** Cumulative occurrences of the identity up to and including this unit. */
  readonly C: Int32Array;
  /** Distance to the previous occurrence of the same identity (0 if first). */
  readonly R: Int32Array;
  /** Distance to the first occurrence of the same identity (0 if first). */
  readonly D: Int32Array;
  /** Unit index of the previous occurrence (-1 if first). Used for recurrence lines. */
  readonly prev: Int32Array;
  /** Distinct identities in order of first appearance (identity of S=k is distinct[k-1]). */
  readonly distinct: readonly string[];
}
