import type { EncodedText, EncodingField } from '../encoding/types';
import { fieldValues } from '../mapping/sources';
import { normalizeArray, rangeOf } from '../mapping/normalization';
import type { NormalizationMode } from '../mapping/types';

const MODES: NormalizationMode[] = ['linear', 'log', 'fixed'];

/**
 * Normalization inspector.
 * For one encoding field, draws the normalized value of every unit (x = unit
 * index, y = normalized value) under each normalization mode. Each pixel
 * column shows the min–max of the units it covers, so no unit is dropped.
 */
export function drawNormalization(
  canvas: HTMLCanvasElement,
  enc: EncodedText,
  field: EncodingField,
  active: NormalizationMode,
  fixedRef: number,
): string {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssW = canvas.clientWidth || 240;
  const cssH = canvas.clientHeight || 120;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  ctx.font = '9px ui-monospace, monospace';
  ctx.textBaseline = 'top';

  const values = fieldValues(enc, field);
  const n = enc.count;
  const bandH = cssH / MODES.length;
  const labelW = 34;
  const plotW = cssW - labelW - 2;

  MODES.forEach((mode, k) => {
    const y0 = k * bandH;
    const norm = normalizeArray(values, mode, fixedRef);
    // fixed scale may exceed 1: show its actual range on the band
    const top = mode === 'fixed' ? Math.max(1, rangeOf(norm).max) : 1;
    const on = mode === active;
    ctx.fillStyle = on ? '#e8e8e8' : '#555';
    ctx.fillText(mode, 0, y0 + 2);
    ctx.fillStyle = '#444';
    ctx.fillText(top === 1 ? '1' : top.toFixed(1), 0, y0 + bandH - 11);
    ctx.strokeStyle = '#222';
    ctx.strokeRect(labelW + 0.5, y0 + 1.5, plotW, bandH - 3);
    if (n === 0) return;
    const h = bandH - 5;
    const env = new Path2D();
    const mean = new Path2D();
    for (let px = 0; px < plotW; px++) {
      const a = Math.floor((px / plotW) * n);
      const b = Math.max(a + 1, Math.floor(((px + 1) / plotW) * n));
      let lo = Infinity;
      let hi = -Infinity;
      let sum = 0;
      let cnt = 0;
      for (let i = a; i < b && i < n; i++) {
        const v = norm[i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
        sum += v;
        cnt++;
      }
      if (cnt === 0) continue;
      const x = labelW + 1 + px + 0.5;
      const yOf = (v: number) => y0 + 2.5 + h - (Math.min(v, top) / top) * h;
      env.moveTo(x, yOf(lo) + 0.5);
      env.lineTo(x, yOf(hi) - 0.5);
      const ym = yOf(sum / cnt);
      if (px === 0) mean.moveTo(x, ym);
      else mean.lineTo(x, ym);
    }
    // envelope: min–max of the units under each pixel column; line: their mean
    ctx.strokeStyle = on ? '#4a4a4a' : '#262626';
    ctx.stroke(env);
    ctx.strokeStyle = on ? '#f0f0f0' : '#666';
    ctx.stroke(mean);
  });

  const r = rangeOf(values);
  let distinctValues = 0;
  if (n > 0) distinctValues = new Set(values).size;
  return `${field}: raw ${r.min}–${r.max} · ${distinctValues} distinct values`;
}
