/**
 * Text segmentation for stratification (Phase 6 §4). No semantic analysis:
 *   chars       consecutive blocks of `length` units
 *   sentences   a segment ends after a run of sentence marks . ! ? … 。 ！ ？
 *               or a line break (marks and following spaces stay with it)
 *   paragraphs  a segment ends after a run of line breaks
 * Segments are [start, end) unit ranges that cover the text in order.
 */
export type SplitMode = 'chars' | 'sentences' | 'paragraphs';

const SENTENCE = /^[.!?…。！？\n]/;
const BREAK = /^\n/;

export function segmentUnits(units: readonly string[], mode: SplitMode, length: number, maxSegments = 512): { ranges: [number, number][]; merged: boolean } {
  const n = units.length;
  let ranges: [number, number][] = [];
  if (mode === 'chars') {
    const L = Math.max(1, Math.floor(length));
    for (let a = 0; a < n; a += L) ranges.push([a, Math.min(n, a + L)]);
  } else {
    const mark = mode === 'sentences' ? SENTENCE : BREAK;
    let a = 0;
    let i = 0;
    while (i < n) {
      if (mark.test(units[i])) {
        // consume the run of marks (and, for sentences, the following spaces)
        while (i + 1 < n && (mark.test(units[i + 1]) || (mode === 'sentences' && units[i + 1] === ' '))) i++;
        ranges.push([a, i + 1]);
        a = i + 1;
      }
      i++;
    }
    if (a < n) ranges.push([a, n]);
  }
  let merged = false;
  if (ranges.length > maxSegments) {
    // keep order; merge neighbours evenly so that at most maxSegments remain
    const out: [number, number][] = [];
    for (let k = 0; k < maxSegments; k++) {
      const s = Math.floor((k * ranges.length) / maxSegments), e = Math.floor(((k + 1) * ranges.length) / maxSegments) - 1;
      out.push([ranges[s][0], ranges[e][1]]);
    }
    ranges = out;
    merged = true;
  }
  return { ranges, merged };
}
