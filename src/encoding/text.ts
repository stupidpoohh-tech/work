/**
 * Text → character sequence.
 *
 * Rules:
 *  - Unicode NFC normalization is applied, so decomposed Hangul jamo
 *    sequences become precomposed syllables (완성형 음절).
 *  - The text is split into Unicode code points (surrogate pairs stay intact).
 *  - Whitespace, punctuation and line breaks are preserved, never removed.
 *  - The code point value itself is never used as a number; characters are
 *    only compared for identity.
 */
export function normalizeText(raw: string): string {
  return raw.normalize('NFC');
}

export function splitChars(source: string): string[] {
  return Array.from(source);
}

/** Readable label for invisible characters (used by tables and exports). */
export function visibleChar(ch: string): string {
  switch (ch) {
    case ' ':
      return '␣';
    case '\n':
      return '↵';
    case '\r':
      return '␍';
    case '\t':
      return '⇥';
    case '\u3000':
      return '□';
    default:
      return ch;
  }
}

export function visibleUnit(unit: string): string {
  return Array.from(unit).map(visibleChar).join('');
}
