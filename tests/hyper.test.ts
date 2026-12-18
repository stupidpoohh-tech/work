import { describe, expect, it } from 'vitest';
import { encodeText } from '../src/encoding';
import {
  DEFAULT_ORDER, HyperEngine, PLANES, advanceRotation, anglesFromArray, buildRaw4, composeRotation, computeStats4,
  identity4, length4, measureOverlap, multiply4, normalize4, planeRotation, project4, allocProjection,
  transformPoints4, transformVec4, transpose4, vec4, coincidentWith,
} from '../src/hyper';
import type { Normalization4, PlaneId, Projection4Settings } from '../src/hyper';
import { defaultConfig, defaultHyper, mergeConfig } from '../src/state/config';

const EPS = 1e-9;

/** Deterministic pseudo-random vectors (LCG) for property checks. */
function vectors(n: number, seed = 7): Float64Array {
  let s = seed;
  const out = new Float64Array(n * 4);
  for (let i = 0; i < out.length; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    out[i] = (s / 2 ** 32) * 20 - 10;
  }
  return out;
}

function expectClose(a: ArrayLike<number>, b: ArrayLike<number>, tol = EPS): void {
  expect(a.length).toBe(b.length);
  for (let i = 0; i < a.length; i++) expect(Math.abs(a[i] - b[i])).toBeLessThanOrEqual(tol);
}

describe('4×4 matrices', () => {
  it('identity and multiplication', () => {
    const a = planeRotation('SR', 33);
    expectClose(multiply4(identity4(), a), a);
    expectClose(multiply4(a, identity4()), a);
    expectClose(transformVec4(identity4(), vec4(1, 2, 3, 4)), [1, 2, 3, 4]);
  });
});

describe('4D rotation engine', () => {
  it('plane rotation by 90° maps the plane axes correctly and fixes the others', () => {
    const axes = [vec4(1, 0, 0, 0), vec4(0, 1, 0, 0), vec4(0, 0, 1, 0), vec4(0, 0, 0, 1)];
    const pairs: Record<PlaneId, [number, number]> = { SC: [0, 1], SR: [0, 2], SD: [0, 3], CR: [1, 2], CD: [1, 3], RD: [2, 3] };
    for (const p of PLANES) {
      const m = planeRotation(p, 90);
      const [a, b] = pairs[p];
      for (let k = 0; k < 4; k++) {
        const r = transformVec4(m, axes[k]);
        const expected = new Float64Array(4);
        if (k === a) expected[b] = 1; // e_a → e_b
        else if (k === b) expected[a] = -1; // e_b → −e_a
        else expected[k] = 1;
        expectClose(r, expected, 1e-12);
      }
    }
  });

  it('every plane matrix is orthogonal (Mᵀ·M = I)', () => {
    for (const p of PLANES) {
      for (const deg of [-180, -97.3, 0, 12.5, 90, 179.9]) {
        const m = planeRotation(p, deg);
        expectClose(multiply4(transpose4(m), m), identity4(), 1e-12);
      }
    }
  });

  it('preserves vector length under compound rotation', () => {
    const v = vectors(500);
    const out = new Float64Array(v.length);
    const m = composeRotation(anglesFromArray([17, -44, 133, 90, -179, 61]), DEFAULT_ORDER);
    transformPoints4(m, v, out, 500);
    for (let i = 0; i < 500; i++) expect(Math.abs(length4(out, 4 * i) - length4(v, 4 * i))).toBeLessThan(1e-9);
  });

  it('360° in any plane restores the original coordinates', () => {
    const v = vectors(200);
    const out = new Float64Array(v.length);
    for (const p of PLANES) {
      transformPoints4(planeRotation(p, 360), v, out, 200);
      expectClose(out, v, 1e-9);
    }
    // 360° in all planes at once
    transformPoints4(composeRotation(anglesFromArray([360, 360, 360, 360, 360, 360]), DEFAULT_ORDER), v, out, 200);
    expectClose(out, v, 1e-9);
  });

  it('rotation followed by the inverse rotation restores the original', () => {
    const v = vectors(200);
    const angles = [23, -71, 145, 8, -130, 99];
    const fwd = composeRotation(anglesFromArray(angles), DEFAULT_ORDER);
    const inv = composeRotation(anglesFromArray(angles.map((a) => -a)), [...DEFAULT_ORDER].reverse());
    const a = new Float64Array(v.length);
    const b = new Float64Array(v.length);
    transformPoints4(fwd, v, a, 200);
    transformPoints4(inv, a, b, 200);
    expectClose(b, v, 1e-9);
    // the inverse of an orthogonal matrix is its transpose
    expectClose(multiply4(inv, fwd), identity4(), 1e-12);
    expectClose(inv, transpose4(fwd), 1e-12);
  });

  it('composition equals sequential application in the stated order', () => {
    const v = vec4(1, 2, 3, 4);
    const angles = anglesFromArray([10, 20, 30, 40, 50, 60]);
    const order: PlaneId[] = ['RD', 'SC', 'CD', 'SR', 'CR', 'SD'];
    let seq = v;
    for (const p of order) seq = transformVec4(planeRotation(p, angles[p]), seq);
    expectClose(transformVec4(composeRotation(angles, order), v), seq, 1e-12);
  });

  it('rotation order changes the result (non-commuting planes)', () => {
    const v = vec4(1, 2, 3, 4);
    const angles = anglesFromArray([40, 0, 70, 0, 0, 0]); // SC and SD share axis S
    const a = transformVec4(composeRotation(angles, ['SC', 'SR', 'SD', 'CR', 'CD', 'RD']), v);
    const b = transformVec4(composeRotation(angles, ['SD', 'SR', 'SC', 'CR', 'CD', 'RD']), v);
    expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2], a[3] - b[3])).toBeGreaterThan(0.1);
    // disjoint planes (SC, RD) commute
    const c = anglesFromArray([40, 0, 0, 0, 0, 70]);
    expectClose(
      transformVec4(composeRotation(c, ['SC', 'RD', 'SR', 'SD', 'CR', 'CD']), v),
      transformVec4(composeRotation(c, ['RD', 'SC', 'SR', 'SD', 'CR', 'CD']), v),
      1e-12,
    );
  });

  it('auto rotation is recomputed from angles; base coordinates never change', () => {
    const enc = encodeText('ABACABA 다른 작업\n'.repeat(40));
    const e = new HyperEngine();
    const h = defaultHyper();
    e.setEncoding(enc);
    e.normalize(h);
    const base = e.base4.slice();
    h.rotation.auto = [true, false, true, false, true, false];
    h.rotation.speed = [37, 0, 11, 0, 23, 0];
    for (let f = 0; f < 3600; f++) {
      advanceRotation(h, 1 / 60);
      e.frame(h);
    }
    expectClose(e.base4, base, 0);
    for (const a of h.rotation.angles) expect(a >= -180 && a < 180).toBe(true);
    // after one full minute: 37·60 = 2220° ≡ 60°, 11·60 = 660° ≡ −60°, 23·60 = 1380° ≡ −60°
    expect(h.rotation.angles[0]).toBeCloseTo(60, 6);
    expect(h.rotation.angles[2]).toBeCloseTo(-60, 6);
    expect(h.rotation.angles[4]).toBeCloseTo(-60, 6);
  });
});

describe('4D normalization', () => {
  const modes: Normalization4[] = ['raw', 'minmax', 'log', 'standard', 'fixed'];

  it('constant axes never produce NaN or Infinity', () => {
    const enc = encodeText('aaaaaaa'); // S constant = 1, all distinct C
    const raw = buildRaw4(enc);
    const stats = computeStats4(raw, enc.count);
    for (const mode of modes) {
      for (const center of ['none', 'mid', 'mean'] as const) {
        const s = { ...defaultHyper().normalization, mode, center };
        const out = normalize4(raw, enc.count, stats, s);
        expect(out.every(Number.isFinite)).toBe(true);
      }
    }
    const single = encodeText('a');
    const r1 = buildRaw4(single);
    for (const mode of modes) {
      const out = normalize4(r1, 1, computeStats4(r1, 1), { ...defaultHyper().normalization, mode, fixedRef: [0, 0, 0, 0] });
      expect(out.every(Number.isFinite)).toBe(true);
    }
  });

  it('mode formulas', () => {
    const enc = encodeText('ABACABA');
    const raw = buildRaw4(enc);
    const st = computeStats4(raw, 7);
    const base = { ...defaultHyper().normalization, center: 'none' as const };
    const mm = normalize4(raw, 7, st, { ...base, mode: 'minmax' });
    expect([0, 1, 2, 3, 4, 5, 6].map((i) => mm[4 * i])).toEqual([0, 0.5, 0, 1, 0, 0.5, 0]); // S ∈ [1,3]
    const std = normalize4(raw, 7, st, { ...base, mode: 'standard' });
    let m = 0, v = 0;
    for (let i = 0; i < 7; i++) m += std[4 * i + 3] / 7;
    for (let i = 0; i < 7; i++) v += (std[4 * i + 3] - m) ** 2 / 7;
    expect(m).toBeCloseTo(0, 12);
    expect(v).toBeCloseTo(1, 12);
    const fx = normalize4(raw, 7, st, { ...base, mode: 'fixed', fixedRef: [2, 2, 2, 2] });
    expect(fx[4 * 6 + 3]).toBe(3); // D = 6 / 2
    const lg = normalize4(raw, 7, st, { ...base, mode: 'log' });
    expect(lg[4 * 6 + 3]).toBeCloseTo(1, 12);
    // raw values are kept separately and never modified
    expect(Array.from(raw.subarray(0, 4))).toEqual([1, 1, 0, 0]);
  });

  it('weight 0 removes an axis; offset and scale apply per axis', () => {
    const enc = encodeText('ABACABA');
    const raw = buildRaw4(enc);
    const s = { ...defaultHyper().normalization, weight: [1, 0, 1, 1] as [number, number, number, number], scale: [2, 1, 1, 1] as [number, number, number, number], offset: [0, 0, 0, 0.25] as [number, number, number, number] };
    const out = normalize4(raw, 7, computeStats4(raw, 7), s);
    for (let i = 0; i < 7; i++) expect(Math.abs(out[4 * i + 1])).toBe(0);
    expect(out[4 * 3]).toBeCloseTo(1); // S = 3 → minmax 1 − mid 0.5 → 0.5 × scale 2
    expect(out[3]).toBeCloseTo(-0.25); // D = 0 → 0 − 0.5 + 0.25
  });

  it('a shared reference gives two texts the same normalization basis', () => {
    const a = encodeText('ABACABA');
    const b = encodeText('ABACABADABACABA');
    const ra = buildRaw4(a);
    const rb = buildRaw4(b);
    const ref = computeStats4(ra, a.count);
    const s = defaultHyper().normalization;
    const na = normalize4(ra, a.count, ref, s);
    const nb = normalize4(rb, b.count, ref, s);
    // identical prefixes map to identical coordinates under the shared basis
    expectClose(nb.subarray(0, 4 * 7), na, 1e-12);
    // with their own statistics they differ
    const nbOwn = normalize4(rb, b.count, computeStats4(rb, b.count), s);
    expect(Array.from(nbOwn.subarray(0, 28))).not.toEqual(Array.from(na));
  });
});

describe('4D projection engine', () => {
  const enc = encodeText('하늘을 우러러 한 점 부끄럼이 없기를,\nABACABA\n'.repeat(20));
  const base: Projection4Settings = defaultHyper().projection;

  function run(settings: Partial<Projection4Settings>, angles = [30, -20, 45, 10, 70, -35]) {
    const e = new HyperEngine();
    const h = defaultHyper();
    Object.assign(h.projection, settings);
    h.rotation.angles = angles as typeof h.rotation.angles;
    e.setEncoding(enc);
    e.normalize(h);
    const r = e.frame(h);
    return { e, r, h };
  }

  it('orthographic 4D→3D drops the selected axis', () => {
    for (const drop of ['S', 'C', 'R', 'D'] as const) {
      const { e, r } = run({ kind: '4d-3d', method: 'orthographic', drop, displayScale: 1 });
      const keep = [0, 1, 2, 3].filter((k) => k !== 'SCRD'.indexOf(drop));
      expect(r.excluded).toEqual([drop]);
      for (let i = 0; i < enc.count; i++) {
        for (let c = 0; c < 3; c++) expect(e.proj.pos[3 * i + c]).toBeCloseTo(e.rot4[4 * i + keep[c]], 5);
        expect(e.proj.hidden[2 * i]).toBeCloseTo(e.rot4[4 * i + 'SCRD'.indexOf(drop)], 5);
      }
    }
  });

  it('perspective uses factor = d / (d − w)', () => {
    const { e } = run({ kind: '4d-3d', method: 'perspective', drop: 'D', distance: 3, displayScale: 1 });
    for (let i = 0; i < enc.count; i++) {
      const w = e.rot4[4 * i + 3];
      const f = 3 / (3 - w);
      expect(e.proj.pos[3 * i]).toBeCloseTo(e.rot4[4 * i] * f, 4);
    }
  });

  it('points too close to the 4D eye are excluded and counted, never Infinity/NaN', () => {
    for (const distance of [0, 0.01, 0.2, 0.4, 1, 5]) {
      const { e, r } = run({ kind: '4d-3d', method: 'perspective', drop: 'D', distance, nearClip: 0.05 });
      expect(e.proj.pos.every(Number.isFinite)).toBe(true);
      let masked = 0;
      for (let i = 0; i < enc.count; i++) {
        const den = distance - e.rot4[4 * i + 3];
        if (den < 0.05) {
          expect(e.proj.mask[i]).toBe(0);
          masked++;
        } else expect(e.proj.mask[i]).toBe(1);
      }
      expect(r.clipped).toBe(masked);
      expect(r.visible + r.clipped).toBe(enc.count);
    }
    // distance 0: every point with w > −0.05 is clipped
    expect(run({ kind: '4d-3d', method: 'perspective', distance: 0 }).r.clipped).toBeGreaterThan(0);
  });

  it('direct 4D→2D uses the two chosen axes and keeps the other two as hidden', () => {
    const { e, r } = run({ kind: '4d-2d', axes2d: ['R', 'C'], displayScale: 1 });
    expect(r.kept).toEqual(['R', 'C']);
    expect(r.excluded).toEqual(['S', 'D']);
    for (let i = 0; i < enc.count; i++) {
      expect(e.proj.pos[3 * i]).toBeCloseTo(e.rot4[4 * i + 2], 5);
      expect(e.proj.pos[3 * i + 1]).toBeCloseTo(e.rot4[4 * i + 1], 5);
      expect(e.proj.pos[3 * i + 2]).toBe(0);
      expect(e.proj.hidden[2 * i + 1]).toBeCloseTo(e.rot4[4 * i + 3], 5);
    }
  });

  it('no NaN / Infinity in any mode × normalization × axis', () => {
    for (const mode of ['raw', 'minmax', 'log', 'standard', 'fixed'] as const) {
      for (const kind of ['4d-3d', '4d-2d', '4d-3d-2d'] as const) {
        for (const method of ['orthographic', 'perspective'] as const) {
          const e = new HyperEngine();
          const h = defaultHyper();
          h.normalization.mode = mode;
          Object.assign(h.projection, { kind, method });
          h.rotation.angles = [180, -180, 90, 45, 0, 13];
          e.setEncoding(enc);
          e.normalize(h);
          e.frame(h);
          expect(e.base4.every(Number.isFinite)).toBe(true);
          expect(e.rot4.every(Number.isFinite)).toBe(true);
          expect(e.proj.pos.every(Number.isFinite)).toBe(true);
          expect(e.proj.hidden.every(Number.isFinite)).toBe(true);
        }
      }
    }
  });

  it('projection keeps one entry per original unit, in index order', () => {
    const { e } = run({});
    expect(e.proj.pos.length).toBe(enc.count * 3);
    expect(e.proj.mask.length).toBe(enc.count);
    // unit i of the projection is unit i of the encoding: un-rotating recovers raw-derived base4
    const raw = e.raw4;
    for (let i = 0; i < enc.count; i++) {
      expect(raw[4 * i]).toBe(enc.S[i]);
      expect(raw[4 * i + 3]).toBe(enc.D[i]);
    }
  });

  it('empty text is handled', () => {
    const e = new HyperEngine();
    const h = defaultHyper();
    e.setEncoding(encodeText(''));
    e.normalize(h);
    expect(e.frame(h)).toMatchObject({ visible: 0, clipped: 0 });
  });

  it('project4 writes into preallocated buffers', () => {
    const buf = allocProjection(2);
    const r = project4(Float64Array.of(1, 2, 3, 4, 5, 6, 7, 8), 2, { ...base, displayScale: 1 }, buf);
    expect(r.kept).toEqual(['S', 'C', 'R']);
    expect(Array.from(buf.pos)).toEqual([1, 2, 3, 5, 6, 7]);
  });
});

describe('information loss inspector', () => {
  it('counts coincident points at a stated tolerance', () => {
    const pos = Float32Array.of(0, 0, 0, 0.001, 0, 0, 5, 5, 5, 5, 5, 9);
    expect(measureOverlap(pos, null, 4, 3, 0.01)).toMatchObject({ overlapping: 2, sharedCells: 1, cells: 3 });
    expect(measureOverlap(pos, null, 4, 2, 0.01)).toMatchObject({ overlapping: 4, sharedCells: 2, cells: 2 });
    expect(measureOverlap(pos, Uint8Array.of(1, 0, 1, 1), 4, 3, 0.01)).toMatchObject({ measured: 3, overlapping: 0 });
    expect(coincidentWith(pos, null, 4, 2, 0.01, 2)).toEqual([2, 3]);
  });
});

describe('10,000+ characters', () => {
  it('normalize, rotate and project quickly with index preserved', () => {
    const t = '인간은 글을 쓰면서 수천, 수만 번에 걸쳐 문자를 선택하고 배열한다.\nThe other work.\n'.repeat(260);
    const enc = encodeText(t);
    expect(enc.count).toBeGreaterThanOrEqual(10000);
    const e = new HyperEngine();
    const h = defaultHyper();
    h.projection.method = 'perspective';
    e.setEncoding(enc);
    e.normalize(h);
    const t0 = performance.now();
    for (let f = 0; f < 60; f++) {
      h.rotation.angles = [f, f * 2, f * 3, -f, -f * 2, f * 0.5];
      e.frame(h);
    }
    const perFrame = (performance.now() - t0) / 60;
    expect(perFrame).toBeLessThan(8);
    expect(e.proj.pos.every(Number.isFinite)).toBe(true);
    expect(e.proj.mask.length).toBe(enc.count);
  });
});

describe('config compatibility', () => {
  it('Phase 1–3 experiment files load with Phase 4 defaults', () => {
    const old = defaultConfig() as unknown as Record<string, unknown>;
    delete old.hyper;
    delete old.mode;
    const c = mergeConfig(JSON.parse(JSON.stringify(old)));
    expect(c.mode).toBe('transform3d');
    expect(c.hyper.rotation.order).toEqual([...DEFAULT_ORDER]);
  });

  it('rotation order and shared reference round-trip; invalid values are rejected', () => {
    const c = defaultConfig();
    c.hyper.rotation.order = ['RD', 'CD', 'CR', 'SD', 'SR', 'SC'];
    c.hyper.normalization.reference = [
      { min: 1, max: 2, mean: 1.5, std: 0.5 }, { min: 1, max: 2, mean: 1.5, std: 0.5 },
      { min: 0, max: 9, mean: 3, std: 2 }, { min: 0, max: 9, mean: 3, std: 2 },
    ];
    const back = mergeConfig(JSON.parse(JSON.stringify(c)));
    expect(back.hyper.rotation.order).toEqual(c.hyper.rotation.order);
    expect(back.hyper.normalization.reference).toEqual(c.hyper.normalization.reference);
    const bad = JSON.parse(JSON.stringify(c));
    bad.hyper.rotation.order = ['SC', 'SC', 'SC', 'SC', 'SC', 'SC'];
    bad.hyper.normalization.reference = [{ min: 'x' }];
    const fixed = mergeConfig(bad);
    expect(fixed.hyper.rotation.order).toEqual([...DEFAULT_ORDER]);
    expect(fixed.hyper.normalization.reference).toBeNull();
  });
});
