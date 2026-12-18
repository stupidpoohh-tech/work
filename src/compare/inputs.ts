/**
 * Comparison inputs.
 *  A  original text
 *  B  the same characters in shuffled order (seeded Fisher–Yates: character
 *     kinds and frequencies are preserved exactly; the same seed always
 *     gives the same order)
 *  C  another text
 *  D  an artificial repetition string
 */
export type InputKind = 'A' | 'B' | 'C' | 'D';
export type ArtificialPattern = 'periodic' | 'zimin' | 'single' | 'fibonacci';

/** mulberry32: small deterministic PRNG (32-bit state). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Shuffle the characters (NFC code points) of a text with a fixed seed. */
export function shuffleText(text: string, seed: number): string {
  const chars = Array.from(text.normalize('NFC'));
  const rnd = mulberry32(seed);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = chars[i];
    chars[i] = chars[j];
    chars[j] = t;
  }
  return chars.join('');
}

/** Character frequency table (for verification). */
export function charFrequency(text: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const c of Array.from(text.normalize('NFC'))) m.set(c, (m.get(c) ?? 0) + 1);
  return m;
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * Artificial repetition strings of a given length.
 *  periodic   ABC…(period)ABC…
 *  zimin      Z1 = A, Zk = Zk−1 · letter(k) · Zk−1  (ABACABADABACABA…)
 *  single     AAAA…
 *  fibonacci  F1 = A, F2 = AB, Fk = Fk−1 · Fk−2  (ABAABABAABAAB…)
 */
export function artificialText(pattern: ArtificialPattern, length: number, period: number): string {
  const n = Math.max(0, Math.floor(length));
  if (n === 0) return '';
  switch (pattern) {
    case 'single':
      return 'A'.repeat(n);
    case 'periodic': {
      const p = Math.max(1, Math.min(ALPHABET.length, Math.floor(period)));
      let s = '';
      for (let i = 0; i < n; i++) s += ALPHABET[i % p];
      return s;
    }
    case 'zimin': {
      // letter at position i (1-based) = number of trailing zeros of i
      let s = '';
      for (let i = 1; i <= n; i++) {
        let k = 0;
        while (((i >> k) & 1) === 0) k++;
        s += ALPHABET[Math.min(k, ALPHABET.length - 1)];
      }
      return s;
    }
    case 'fibonacci': {
      let a = 'A';
      let b = 'AB';
      while (b.length < n) [a, b] = [b, b + a];
      return b.slice(0, n);
    }
  }
}

export interface InputSettings {
  shuffleSeed: number;
  otherText: string;
  artificial: { pattern: ArtificialPattern; period: number; length: number };
}

/** Resolve an input kind to a text. Length 0 for D means "same length as A". */
export function resolveInput(kind: InputKind, original: string, s: InputSettings): string {
  switch (kind) {
    case 'A':
      return original;
    case 'B':
      return shuffleText(original, s.shuffleSeed);
    case 'C':
      return s.otherText;
    case 'D': {
      const len = s.artificial.length > 0 ? s.artificial.length : Array.from(original.normalize('NFC')).length;
      return artificialText(s.artificial.pattern, len, s.artificial.period);
    }
  }
}
