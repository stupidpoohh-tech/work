import { describe, expect, it } from 'vitest';
import { encodeText } from '../src/encoding';
import { LAYOUT_IDS, computeStructure, normalizeArray } from '../src/mapping';
import { defaultConfig } from '../src/state/config';

const text = 'ABACABA 다른 작업\n'.repeat(50);

describe('spatial mapping engine', () => {
  const enc = encodeText(text);
  const params = defaultConfig().mapping;

  for (const layout of LAYOUT_IDS) {
    for (const basis of ['index', 'encoded'] as const) {
      it(`${layout}/${basis}: one finite xyz per unit, deterministic`, () => {
        const a = computeStructure(enc, { layout, basis }, params);
        const b = computeStructure(enc, { layout, basis }, params);
        expect(a.length).toBe(enc.count * 3);
        expect(a.every(Number.isFinite)).toBe(true);
        expect(Array.from(a)).toEqual(Array.from(b));
      });
    }
  }

  it('index-only planar layouts have z = 0', () => {
    for (const layout of ['linear', 'grid', 'polar', 'spiral'] as const) {
      const p = computeStructure(enc, { layout, basis: 'index' }, params);
      for (let i = 0; i < enc.count; i++) expect(p[3 * i + 2]).toBe(0);
    }
  });

  it('encoded basis differs from index-only when channels are bound', () => {
    const a = computeStructure(enc, { layout: 'grid', basis: 'index' }, params);
    const b = computeStructure(enc, { layout: 'grid', basis: 'encoded' }, params);
    expect(Array.from(a)).not.toEqual(Array.from(b));
  });

  it('grid places index i at column i mod W', () => {
    const p = { ...params, width: 4, spacing: 1, scale: [1, 1, 1] as [number, number, number] };
    const e = encodeText('ABCDEFGH');
    const out = computeStructure(e, { layout: 'grid', basis: 'index' }, p);
    expect(out[0]).toBeCloseTo(-1.5);
    expect(out[3 * 4]).toBeCloseTo(-1.5);
    expect(out[1]).toBeCloseTo(0.5);
    expect(out[3 * 4 + 1]).toBeCloseTo(-0.5);
  });

  it('normalization modes', () => {
    const v = [0, 1, 3, 7];
    expect(Array.from(normalizeArray(v, 'linear', 1))).toEqual([0, 1 / 7, 3 / 7, 1]);
    const log = normalizeArray(v, 'log', 1);
    expect(log[0]).toBe(0);
    expect(log[3]).toBeCloseTo(1);
    expect(log[1]).toBeCloseTo(Math.log(2) / Math.log(8));
    expect(Array.from(normalizeArray(v, 'fixed', 2))).toEqual([0, 0.5, 1.5, 3.5]);
  });
});
