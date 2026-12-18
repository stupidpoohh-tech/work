import type { EncodedText, EncodingField } from '../encoding/types';
import type { Source } from './types';

/** Raw values of an encoding field as an indexable array. */
export function fieldValues(enc: EncodedText, field: EncodingField): Int32Array {
  switch (field) {
    case 'index':
      return enc.index;
    case 'S':
      return enc.S;
    case 'C':
      return enc.C;
    case 'R':
      return enc.R;
    case 'D':
      return enc.D;
  }
}

export function sourceValues(enc: EncodedText, source: Source): Int32Array | null {
  return source === 'none' ? null : fieldValues(enc, source);
}
