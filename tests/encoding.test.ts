import { describe, expect, it } from 'vitest';
import { encodeText, occurrencesOf } from '../src/encoding';
import { encodingToCSV, encodingToJSON } from '../src/export/encodingExport';

const arr = (a: Int32Array) => Array.from(a);

/** Brute-force reference implementation straight from the definitions. */
function reference(units: string[]) {
  const S: number[] = [], C: number[] = [], R: number[] = [], D: number[] = [];
  const order: string[] = [];
  units.forEach((u, i) => {
    if (!order.includes(u)) order.push(u);
    S.push(order.indexOf(u) + 1);
    const before = units.slice(0, i).map((x, k) => (x === u ? k : -1)).filter((k) => k >= 0);
    C.push(before.length + 1);
    R.push(before.length ? i - before[before.length - 1] : 0);
    D.push(before.length ? i - before[0] : 0);
  });
  return { S, C, R, D };
}

describe('encoding engine', () => {
  it('ABACABA matches the specification', () => {
    const e = encodeText('ABACABA');
    expect(arr(e.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(arr(e.S)).toEqual([1, 2, 1, 3, 1, 2, 1]);
    expect(arr(e.C)).toEqual([1, 1, 2, 1, 3, 2, 4]);
    expect(arr(e.R)).toEqual([0, 0, 2, 0, 2, 4, 2]);
    expect(arr(e.D)).toEqual([0, 0, 2, 0, 4, 4, 6]);
    expect(e.distinct).toEqual(['A', 'B', 'C']);
  });

  it('Korean syllables are units; decomposed jamo are NFC-composed', () => {
    const decomposed = '\u1100\u1161\u1102\u1161\u1100\u1161'; // 가나가 as jamo
    const e = encodeText(decomposed);
    expect(e.chars).toEqual(['가', '나', '가']);
    expect(arr(e.S)).toEqual([1, 2, 1]);
    expect(arr(e.R)).toEqual([0, 0, 2]);
    expect(e.source).toBe('가나가');
  });

  it('keeps spaces, punctuation and line breaks as units', () => {
    const t = '하늘을 우러러\n한 점, 부끄럼이\n';
    const e = encodeText(t);
    expect(e.count).toBe(Array.from(t).length);
    expect(e.chars.join('')).toBe(t);
    const nl = e.units.map((u, i) => (u === '\n' ? i : -1)).filter((i) => i >= 0);
    expect(nl).toEqual([7, 17]);
    expect(e.R[17]).toBe(10);
    expect(e.D[17]).toBe(10);
    expect(e.C[17]).toBe(2);
    const sp = e.units.map((u, i) => (u === ' ' ? i : -1)).filter((i) => i >= 0);
    expect(sp).toEqual([3, 9, 12]);
    expect(e.units.includes(',')).toBe(true);
  });

  it('mixed English / Korean / emoji matches the brute-force definition', () => {
    const t = 'The other work 다른 작업 — the other WORK. 😀 다른 😀\r\n\tend';
    const e = encodeText(t);
    const ref = reference(Array.from(t.normalize('NFC')));
    expect(arr(e.S)).toEqual(ref.S);
    expect(arr(e.C)).toEqual(ref.C);
    expect(arr(e.R)).toEqual(ref.R);
    expect(arr(e.D)).toEqual(ref.D);
    expect(e.units.filter((u) => u === '😀').length).toBe(2); // surrogate pair stays one unit
    expect(e.units.includes('\r')).toBe(true);
    expect(e.units.includes('\t')).toBe(true);
  });

  it('is case-sensitive and compares identity only', () => {
    const e = encodeText('aAa');
    expect(arr(e.S)).toEqual([1, 2, 1]);
  });

  it('empty text yields an empty encoding', () => {
    const e = encodeText('');
    expect(e.count).toBe(0);
  });

  it('prev points at the previous occurrence', () => {
    const e = encodeText('ABACABA');
    expect(arr(e.prev)).toEqual([-1, -1, 0, -1, 2, 1, 4]);
    expect(occurrencesOf(e, 3)).toEqual([3]);
    expect(occurrencesOf(e, 0)).toEqual([0, 2, 4, 6]);
  });

  it('N-gram units (N=2) slide over characters and keep start positions', () => {
    const e = encodeText('ABABA', { n: 2 });
    expect(e.units).toEqual(['AB', 'BA', 'AB', 'BA']);
    expect(arr(e.index)).toEqual([0, 1, 2, 3]);
    expect(arr(e.S)).toEqual([1, 2, 1, 2]);
    expect(arr(e.R)).toEqual([0, 0, 2, 2]);
    expect(encodeText('A', { n: 2 }).count).toBe(0);
  });

  it('10,000+ characters encode correctly and quickly', () => {
    const base = '인간은 글을 쓰면서 수천, 수만 번에 걸쳐 문자를 선택하고 배열한다.\n';
    const t = base.repeat(Math.ceil(10500 / base.length));
    const t0 = performance.now();
    const e = encodeText(t);
    const ms = performance.now() - t0;
    expect(e.count).toBe(Array.from(t).length);
    expect(e.count).toBeGreaterThanOrEqual(10000);
    expect(ms).toBeLessThan(200);
    const L = Array.from(base).length;
    // every character in the second repetition is exactly one period after its previous occurrence or closer
    for (let i = L; i < 2 * L; i++) expect(e.R[i]).toBeLessThanOrEqual(L);
  });

  it('CSV and JSON exports preserve the text–encoding correspondence', () => {
    const t = 'a, "b"\n가 a';
    const e = encodeText(t);
    const json = encodingToJSON(e);
    expect(json.units.map((u) => u.unit).join('')).toBe(t);
    expect(json.units.map((u) => u.index)).toEqual(arr(e.index));
    const csv = encodingToCSV(e);
    const lines = csv.trimEnd().split('\r\n');
    expect(lines[0]).toBe('index,unit,S,C,R,D,prev');
    expect(lines[1]).toBe('0,a,1,1,0,0,-1');
    expect(csv).toContain('"""",'); // quote character escaped
    expect(csv).toContain('"\n"'); // newline unit quoted
    expect(csv).toContain('" "'); // space unit quoted
  });
});
