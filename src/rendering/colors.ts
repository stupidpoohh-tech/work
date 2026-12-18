import type { EncodedText } from '../encoding/types';
import type { ColorMode, Palette } from '../state/config';

/**
 * Colour channels. Every colour is a monotone function of one number:
 *   mono      constant
 *   sequence  index / (count − 1)
 *   S|C|R|D   (v − min) / (max − min) of the raw encoding value
 *   hidden    value of the coordinate excluded by the 4D projection,
 *             min–max over the visible units of the current frame
 * No semantic or emotional mapping is used.
 */

// Ramp palette stops (dark → light), interpolated linearly in RGB.
const RAMP: [number, number, number][] = [
  [0x6f / 255, 0x36 / 255, 0xff / 255],
  [0x28 / 255, 0x70 / 255, 0xff / 255],
  [0x00 / 255, 0xb7 / 255, 0xff / 255],
  [0x00 / 255, 0xdc / 255, 0x84 / 255],
];

const GRAY_FLOOR = 0.16;

export function paletteColor(t: number, palette: Palette, out: Float32Array, o: number, light = 1): void {
  const u = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
  if (palette === 'gray') {
    const g = (GRAY_FLOOR + (1 - GRAY_FLOOR) * u) * light;
    out[o] = out[o + 1] = out[o + 2] = g;
    return;
  }
  const x = u * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(x));
  const f = x - i;
  const a = RAMP[i], b = RAMP[i + 1];
  out[o] = (a[0] + (b[0] - a[0]) * f) * light;
  out[o + 1] = (a[1] + (b[1] - a[1]) * f) * light;
  out[o + 2] = (a[2] + (b[2] - a[2]) * f) * light;
}

function rangeMasked(v: ArrayLike<number>, stride: number, off: number, count: number, mask: Uint8Array | null): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < count; i++) {
    if (mask && !mask[i]) continue;
    const x = v[stride * i + off];
    if (x < lo) lo = x;
    if (x > hi) hi = x;
  }
  return lo === Infinity ? [0, 0] : [lo, hi];
}

export interface HiddenInput {
  hidden: Float32Array;
  /** Number of hidden axes (1 for 4D → 3D, 2 for 4D → 2D). */
  hiddenCount: 1 | 2;
  mask: Uint8Array | null;
}

export function computeColors(
  mode: ColorMode,
  palette: Palette,
  enc: EncodedText,
  out: Float32Array,
  hidden: HiddenInput | null = null,
): Float32Array {
  const n = enc.count;
  if (mode === 'mono' || (mode === 'hidden' && hidden === null)) {
    out.fill(1, 0, n * 3);
    return out;
  }
  if (mode === 'hidden' && hidden) {
    const { hidden: h, mask, hiddenCount } = hidden;
    const [lo, hi] = rangeMasked(h, 2, 0, n, mask);
    const span = hi - lo;
    let lo2 = 0, span2 = 0;
    if (hiddenCount === 2) {
      const r = rangeMasked(h, 2, 1, n, mask);
      lo2 = r[0];
      span2 = r[1] - r[0];
    }
    for (let i = 0; i < n; i++) {
      const t = span > 0 ? (h[2 * i] - lo) / span : 0.5;
      // 4D → 2D with the ramp palette: hue = first hidden axis, lightness = second.
      const light = hiddenCount === 2 && palette === 'ramp' ? 0.25 + 0.75 * (span2 > 0 ? (h[2 * i + 1] - lo2) / span2 : 1) : 1;
      paletteColor(t, palette, out, 3 * i, light);
    }
    return out;
  }
  const values: ArrayLike<number> =
    mode === 'sequence' ? enc.index : mode === 'S' ? enc.S : mode === 'C' ? enc.C : mode === 'R' ? enc.R : enc.D;
  const [lo, hi] = rangeMasked(values, 1, 0, n, null);
  const span = hi - lo;
  for (let i = 0; i < n; i++) paletteColor(span > 0 ? (values[i] - lo) / span : 0, palette, out, 3 * i);
  return out;
}
