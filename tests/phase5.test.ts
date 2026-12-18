import { describe, expect, it } from 'vitest';
import { encodeText } from '../src/encoding';
import { artificialText, charFrequency, resolveInput, shuffleText } from '../src/compare/inputs';
import { autoDomain, densityCPU, kernel, maxOf, toneValue } from '../src/shader/fieldMath';
import type { ToneParams } from '../src/shader/fieldMath';
import { aggregationFor, cell, fullWindow, matrixCPU, pixelValue } from '../src/shader/recurrenceMath';
import type { RecurrenceParams } from '../src/shader/recurrenceMath';
import { computeCreases, foldPoint } from '../src/surface/crease';

const FULL: RecurrenceParams = { relation: 'full', intervalMin: 1, intervalMax: 1e9, ngram: 2 };

describe('recurrence matrix', () => {
  it('ABBA and 가나나가 produce the same repetition structure', () => {
    const a = encodeText('ABBA');
    const b = encodeText('가나나가');
    for (const relation of ['full', 'previous', 'interval', 'ngram'] as const) {
      const p = { ...FULL, relation, intervalMin: 1, intervalMax: 2, ngram: 2 };
      const ma = matrixCPU(a.S, a.prev, a.count, fullWindow(4), 4, p);
      const mb = matrixCPU(b.S, b.prev, b.count, fullWindow(4), 4, p);
      expect(Array.from(ma)).toEqual(Array.from(mb));
    }
    const m = matrixCPU(a.S, a.prev, 4, fullWindow(4), 4, FULL);
    // rows j, columns i:  A B B A
    expect(Array.from(m)).toEqual([1, 0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1, 0, 0, 1]);
  });

  it('relations', () => {
    const e = encodeText('ABACABA');
    const c = (i: number, j: number, p: Partial<RecurrenceParams>) => cell(e.S, e.prev, e.count, i, j, { ...FULL, ...p });
    expect(c(0, 6, {})).toBe(1);
    expect(c(0, 6, { relation: 'previous' })).toBe(0); // A@0 → A@2 → A@4 → A@6
    expect(c(4, 6, { relation: 'previous' })).toBe(1);
    expect(c(0, 4, { relation: 'interval', intervalMin: 3, intervalMax: 4 })).toBe(1);
    expect(c(0, 2, { relation: 'interval', intervalMin: 3, intervalMax: 4 })).toBe(0);
    expect(c(0, 4, { relation: 'ngram', ngram: 3 })).toBe(1); // ABA = ABA
    expect(c(0, 2, { relation: 'ngram', ngram: 2 })).toBe(0); // AB ≠ AC
    expect(c(5, 6, { relation: 'ngram', ngram: 3 })).toBe(0); // window leaves the text
  });

  it('is symmetric and has a unit diagonal (full)', () => {
    const e = encodeText('하늘을 우러러 한 점 부끄럼이 없기를,\n');
    for (let i = 0; i < e.count; i++) {
      expect(cell(e.S, e.prev, e.count, i, i, FULL)).toBe(1);
      for (let j = 0; j < e.count; j++) expect(cell(e.S, e.prev, e.count, i, j, FULL)).toBe(cell(e.S, e.prev, e.count, j, i, FULL));
    }
  });

  it('different arrangements of the same length give different matrices', () => {
    const a = encodeText('ABAB');
    const b = encodeText('AABB');
    expect(Array.from(matrixCPU(a.S, a.prev, 4, fullWindow(4), 4, FULL))).not.toEqual(Array.from(matrixCPU(b.S, b.prev, 4, fullWindow(4), 4, FULL)));
  });

  it('aggregation over a 10,000-character text without storing the matrix', () => {
    const t = '인간은 글을 쓰면서 수천, 수만 번에 걸쳐 문자를 선택하고 배열한다.\n'.repeat(260);
    const e = encodeText(t);
    expect(e.count).toBeGreaterThan(10000);
    const agg = aggregationFor(e.count, 128);
    expect(agg.samples).toBe(16);
    expect(agg.exact).toBe(false);
    const t0 = performance.now();
    const m = matrixCPU(e.S, e.prev, e.count, fullWindow(e.count), 128, FULL);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(m.every((v) => v >= 0 && v <= 1)).toBe(true);
    // the exact-block case equals the true mean
    const small = encodeText('ABACABADABACABAE');
    const v = pixelValue(small.S, small.prev, 16, fullWindow(16), 4, 0, 0, FULL);
    let s = 0;
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) s += cell(small.S, small.prev, 16, i, j, FULL);
    expect(v).toBeCloseTo(s / 16, 12);
    expect(aggregationFor(16, 4).exact).toBe(true);
  });
});

describe('density field', () => {
  it('kernel: compact, maximum at centre, accumulates additively', () => {
    expect(kernel(0, 4, 2)).toBe(2);
    expect(kernel(4, 4, 1)).toBe(0);
    expect(kernel(2, 4, 1)).toBeCloseTo(0.5625);
    const pos = Float32Array.of(0, 0, 0, 0, 0, 0); // two coincident points
    const one = densityCPU(pos, null, 1, 'XY', { cx: 0, cy: 0, half: 1 }, { resolution: 32, radius: 0.1, strength: 1 });
    const two = densityCPU(pos, null, 2, 'XY', { cx: 0, cy: 0, half: 1 }, { resolution: 32, radius: 0.1, strength: 1 });
    for (let i = 0; i < one.length; i++) expect(two[i]).toBeCloseTo(2 * one[i], 6);
    expect(maxOf(two)).toBeGreaterThan(1.5);
  });

  it('masked points do not contribute; domain covers the points', () => {
    const pos = Float32Array.of(-1, -1, 0, 1, 1, 0, 50, 50, 0);
    const dom = autoDomain(pos, Uint8Array.of(1, 1, 0), 3, 'XY', 0);
    expect(dom).toEqual({ cx: 0, cy: 0, half: 1 });
    const d = densityCPU(pos, Uint8Array.of(1, 1, 0), 3, 'XY', dom, { resolution: 16, radius: 0.05, strength: 1 });
    expect(d.every(Number.isFinite)).toBe(true);
  });

  it('tone mapping: auto vs fixed reference, log, threshold', () => {
    const t: ToneParams = { scale: 'linear', normalization: 'auto', reference: 10, exposure: 0, contrast: 1, threshold: 0 };
    expect(toneValue(5, 10, t)).toBe(0.5);
    expect(toneValue(5, 20, t)).toBe(0.25); // auto follows the text's own max
    expect(toneValue(5, 20, { ...t, normalization: 'fixed' })).toBe(0.5); // fixed ignores it
    expect(toneValue(10, 10, { ...t, scale: 'log' })).toBeCloseTo(1);
    expect(toneValue(1, 10, { ...t, threshold: 0.2 })).toBe(0);
    expect(toneValue(0, 0, t)).toBe(0); // empty field: no division by zero
  });
});

describe('comparison inputs', () => {
  const text = '인간은 글을 쓰면서 수천, 수만 번에 걸쳐 문자를 선택하고 배열한다.\nABACABA\n';

  it('seeded shuffle preserves character kinds and frequencies exactly', () => {
    const s = shuffleText(text, 1234);
    expect(s).not.toBe(text);
    expect(charFrequency(s)).toEqual(charFrequency(text));
    expect(Array.from(s).length).toBe(Array.from(text).length);
    expect(shuffleText(text, 1234)).toBe(s); // reproducible
    expect(shuffleText(text, 1235)).not.toBe(s);
  });

  it('artificial strings', () => {
    expect(artificialText('periodic', 7, 3)).toBe('ABCABCA');
    expect(artificialText('zimin', 15, 0)).toBe('ABACABADABACABA');
    expect(artificialText('fibonacci', 13, 0)).toBe('ABAABABAABAAB');
    expect(artificialText('single', 4, 0)).toBe('AAAA');
    const d = resolveInput('D', text, { shuffleSeed: 1, otherText: '', artificial: { pattern: 'periodic', period: 5, length: 0 } });
    expect(Array.from(d).length).toBe(Array.from(text).length);
  });

  it('same length, different arrangement → different recurrence and density structure', () => {
    const a = encodeText(text);
    const b = encodeText(shuffleText(text, 7));
    const res = 32;
    const ma = matrixCPU(a.S, a.prev, a.count, fullWindow(a.count), res, FULL);
    const mb = matrixCPU(b.S, b.prev, b.count, fullWindow(b.count), res, FULL);
    let diff = 0;
    for (let i = 0; i < ma.length; i++) diff += Math.abs(ma[i] - mb[i]);
    expect(diff / ma.length).toBeGreaterThan(0.001);
    // global statistics that ignore order are identical
    expect([...a.S].sort().join()).not.toBe(''); // sanity
    expect(a.distinct.length).toBe(b.distinct.length);
  });
});

describe('crease pattern', () => {
  it('depends on the text and folds rigidly', () => {
    const a = computeCreases(encodeText('인간은 글을 쓰면서 수천, 수만 번에 걸쳐 문자를 선택하고 배열한다.'), 'segment', 8, 60);
    const b = computeCreases(encodeText('ABCDEFGHIJKLMNOPQRSTUVWXYZABCDEFGHIJKLMNOPQRSTUVWXYZ'), 'segment', 8, 60);
    expect(a.length).toBe(8);
    expect(a.map((c) => c.position)).not.toEqual(b.map((c) => c.position));
    for (let k = 1; k < a.length; k++) expect(a[k].position).toBeGreaterThan(a[k - 1].position);
    for (const c of a) expect(Math.abs(c.angle)).toBeLessThanOrEqual(60 + 1e-9);
    const r = computeCreases(encodeText('ABACABADABACABA'), 'recurrence', 4, 45);
    expect(r.length).toBe(4);
    // rigid folding: every panel keeps its width
    const bounds = [0, ...a.map((c) => c.position), 1];
    for (let k = 0; k + 1 < bounds.length; k++) {
      const e0 = bounds[k] + 1e-9, e1 = bounds[k + 1] - 1e-9;
      const p0 = foldPoint(e0, a, 1), p1 = foldPoint(e1, a, 1);
      expect(Math.hypot(p1.u - p0.u, p1.z - p0.z)).toBeCloseTo(e1 - e0, 6);
    }
    // progress 0 = flat
    expect(foldPoint(0.7, a, 0)).toMatchObject({ u: 0.7, z: 0 });
  });
});
