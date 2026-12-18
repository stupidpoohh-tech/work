import type { EncodedText, EncodingOptions } from './types';
import { normalizeText, splitChars } from './text';

export const DEFAULT_ENCODING_OPTIONS: EncodingOptions = { n: 1 };

/**
 * Encode a text into the S / C / R / D table.
 *
 * For each unit at position i (identity u):
 *   S = order of first appearance of u among distinct identities (1-based)
 *   C = number of occurrences of u in positions [0, i]
 *   R = i − (previous position of u), or 0 at the first appearance
 *   D = i − (first position of u),    or 0 at the first appearance
 *
 * Verified example: ABACABA →
 *   S = [1,2,1,3,1,2,1]  C = [1,1,2,1,3,2,4]
 *   R = [0,0,2,0,2,4,2]  D = [0,0,2,0,4,4,6]
 */
export function encodeText(raw: string, options: Partial<EncodingOptions> = {}): EncodedText {
  const n = sanitizeN(options.n ?? DEFAULT_ENCODING_OPTIONS.n);
  const source = normalizeText(raw);
  const chars = splitChars(source);
  const count = chars.length >= n ? chars.length - n + 1 : 0;

  const units: string[] = new Array(count);
  const index = new Int32Array(count);
  const S = new Int32Array(count);
  const C = new Int32Array(count);
  const R = new Int32Array(count);
  const D = new Int32Array(count);
  const prev = new Int32Array(count);
  const distinct: string[] = [];

  // identity → [S, count, firstPos, lastPos]
  const seen = new Map<string, { s: number; c: number; first: number; last: number }>();

  for (let i = 0; i < count; i++) {
    const unit = n === 1 ? chars[i] : chars.slice(i, i + n).join('');
    units[i] = unit;
    index[i] = i;
    const rec = seen.get(unit);
    if (rec === undefined) {
      distinct.push(unit);
      const s = distinct.length;
      seen.set(unit, { s, c: 1, first: i, last: i });
      S[i] = s;
      C[i] = 1;
      R[i] = 0;
      D[i] = 0;
      prev[i] = -1;
    } else {
      rec.c += 1;
      S[i] = rec.s;
      C[i] = rec.c;
      R[i] = i - rec.last;
      D[i] = i - rec.first;
      prev[i] = rec.last;
      rec.last = i;
    }
  }

  return { raw, source, chars, n, count, units, index, S, C, R, D, prev, distinct };
}

export function sanitizeN(n: number): number {
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(16, Math.floor(n)));
}

/** All unit positions that share the identity of unit `i` (ascending). */
export function occurrencesOf(enc: EncodedText, i: number): number[] {
  if (i < 0 || i >= enc.count) return [];
  const s = enc.S[i];
  const out: number[] = [];
  for (let k = 0; k < enc.count; k++) if (enc.S[k] === s) out.push(k);
  return out;
}
