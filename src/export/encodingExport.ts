import type { EncodedText } from '../encoding/types';

function csvCell(s: string): string {
  return /[",\n\r]/.test(s) || s !== s.trim() || s === '' ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * CSV of the encoding table. The `unit` column holds the exact characters
 * (quoted when needed) so the original text can be rebuilt from the file.
 */
export function encodingToCSV(enc: EncodedText): string {
  const lines = ['index,unit,S,C,R,D,prev'];
  for (let i = 0; i < enc.count; i++) {
    lines.push([enc.index[i], csvCell(enc.units[i]), enc.S[i], enc.C[i], enc.R[i], enc.D[i], enc.prev[i]].join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

export interface EncodingJSON {
  format: 'the-other-work/encoding';
  version: 1;
  normalization: 'NFC';
  n: number;
  source: string;
  count: number;
  distinct: string[];
  units: { index: number; unit: string; S: number; C: number; R: number; D: number; prev: number }[];
}

export function encodingToJSON(enc: EncodedText): EncodingJSON {
  const units = new Array(enc.count);
  for (let i = 0; i < enc.count; i++) {
    units[i] = { index: enc.index[i], unit: enc.units[i], S: enc.S[i], C: enc.C[i], R: enc.R[i], D: enc.D[i], prev: enc.prev[i] };
  }
  return {
    format: 'the-other-work/encoding',
    version: 1,
    normalization: 'NFC',
    n: enc.n,
    source: enc.source,
    count: enc.count,
    distinct: [...enc.distinct],
    units,
  };
}
