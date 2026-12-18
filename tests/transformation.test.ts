import { describe, expect, it } from 'vitest';
import { encodeText } from '../src/encoding';
import { LAYOUT_IDS, computeStructure } from '../src/mapping';
import { advance, interpolatePositions, verifyTransformation } from '../src/transformation';
import { defaultConfig } from '../src/state/config';

describe('dimension transformation engine', () => {
  const enc = encodeText('하늘을 우러러 한 점 부끄럼이 없기를,\nABACABA\n'.repeat(30));
  const params = defaultConfig().mapping;

  it('every layout pair preserves unit count and per-unit identity', () => {
    for (const a of LAYOUT_IDS) {
      for (const b of LAYOUT_IDS) {
        const from = computeStructure(enc, { layout: a, basis: 'index' }, params);
        const to = computeStructure(enc, { layout: b, basis: 'encoded' }, params);
        const out = new Float32Array(from.length);
        for (const t of [0, 0.37, 1]) {
          interpolatePositions(from, to, t, out);
          expect(verifyTransformation(enc.count, from, to, out)).toEqual({ ok: true, units: enc.count });
        }
        // endpoints equal the structures exactly
        interpolatePositions(from, to, 0, out);
        expect(Array.from(out)).toEqual(Array.from(from));
        interpolatePositions(from, to, 1, out);
        expect(Array.from(out)).toEqual(Array.from(to));
        // unit i stays on the segment from[i] → to[i]
        interpolatePositions(from, to, 0.5, out);
        const i = 17;
        for (let c = 0; c < 3; c++) expect(out[3 * i + c]).toBeCloseTo((from[3 * i + c] + to[3 * i + c]) / 2, 3);
      }
    }
  });

  it('rejects structures of different size', () => {
    expect(() => interpolatePositions(new Float32Array(6), new Float32Array(9), 0.5, new Float32Array(6))).toThrow();
  });

  it('playback: once / repeat / pingpong / reverse', () => {
    const base = { t: 0.9, playing: true, direction: 1 as const, speed: 1, loop: 'once' as const };
    expect(advance(base, 4)).toMatchObject({ t: 1, playing: false });
    const r = advance({ ...base, loop: 'repeat' }, 0.8);
    expect(r.t).toBeCloseTo(0.1);
    const p = advance({ ...base, loop: 'pingpong' }, 0.8);
    expect(p.t).toBeCloseTo(0.9);
    expect(p.direction).toBe(-1);
    const rev = advance({ ...base, direction: -1 }, 2);
    expect(rev.t).toBeCloseTo(0.4);
    expect(advance({ ...base, playing: false }, 1).t).toBe(0.9);
  });
});
