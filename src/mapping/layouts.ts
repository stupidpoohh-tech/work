import type { LayoutDef, LayoutId, LayoutInput } from './types';

/**
 * Coordinate generation functions.
 *
 * Every function receives the same LayoutInput (encoding-derived channels +
 * shared MappingParams) and writes exactly 3·count floats. No function adds,
 * removes or reorders units: out[3i..3i+2] always belongs to unit i.
 *
 * Common conventions:
 *   o        raw order value of the unit (index by default)
 *   W        resolved width (units per row / ring / layer side)
 *   slot     o mod W           (position within a row / ring)
 *   row      floor(o / W)      (row / ring / layer number)
 *   x,y,z    normalized channels × amplitude, added along world axes
 *   radial   normalized channel × amplitude, added along the radius
 *   scale    applied to the final coordinate
 * Y is up; the front view looks at the XY plane.
 */

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

/** Width actually used by a layout. width ≤ 0 means "auto" from the unit count. */
export function resolveWidth(layout: LayoutId, width: number, count: number): number {
  if (width >= 1) return Math.floor(width);
  const n = Math.max(1, count);
  switch (layout) {
    case 'cubic':
      return Math.max(1, Math.ceil(Math.cbrt(n)));
    default:
      return Math.max(1, Math.ceil(Math.sqrt(n)));
  }
}

function mod(a: number, w: number): number {
  return a - w * Math.floor(a / w);
}

function finish(inp: LayoutInput, i: number, px: number, py: number, pz: number, out: Float32Array): void {
  const p = inp.params;
  const a = p.amplitude;
  const [sx, sy, sz] = p.scale;
  out[3 * i] = (px + inp.x[i] * a) * sx;
  out[3 * i + 1] = (py + inp.y[i] * a) * sy;
  out[3 * i + 2] = (pz + inp.z[i] * a) * sz;
}

function linear(inp: LayoutInput, out: Float32Array): void {
  const { spacing, rotation } = inp.params;
  const c = (inp.count - 1) / 2;
  const cr = Math.cos(rotation * DEG);
  const sr = Math.sin(rotation * DEG);
  for (let i = 0; i < inp.count; i++) {
    const t = (inp.order[i] - c) * spacing;
    finish(inp, i, t * cr, t * sr, 0, out);
  }
}

function grid(inp: LayoutInput, out: Float32Array): void {
  const { spacing, rotation } = inp.params;
  const W = resolveWidth('grid', inp.params.width, inp.count);
  const rows = Math.max(1, Math.ceil(inp.count / W));
  const cr = Math.cos(rotation * DEG);
  const sr = Math.sin(rotation * DEG);
  for (let i = 0; i < inp.count; i++) {
    const o = inp.order[i];
    const col = mod(o, W);
    const row = Math.floor(o / W);
    const gx = (col - (W - 1) / 2) * spacing;
    const gy = -(row - (rows - 1) / 2) * spacing;
    finish(inp, i, gx * cr - gy * sr, gx * sr + gy * cr, 0, out);
  }
}

function polar(inp: LayoutInput, out: Float32Array): void {
  const { spacing, radius, rotation, twist, amplitude } = inp.params;
  const W = resolveWidth('polar', inp.params.width, inp.count);
  for (let i = 0; i < inp.count; i++) {
    const o = inp.order[i];
    const ring = Math.floor(o / W);
    const th = (TAU * mod(o, W)) / W + rotation * DEG + ring * twist * DEG;
    const r = radius + ring * spacing + inp.radial[i] * amplitude;
    finish(inp, i, r * Math.cos(th), r * Math.sin(th), 0, out);
  }
}

/**
 * Archimedean spiral r = R + b·θ with b = spacing / 2π (turns are `spacing`
 * apart), sampled at equal arc length: unit o lies at arc length s = o·spacing.
 * Arc length s(θ) ≈ R·θ + b·θ²/2  ⇒  θ = (−R + √(R² + 2·b·s)) / b.
 */
function spiral(inp: LayoutInput, out: Float32Array): void {
  const { spacing, radius, rotation, amplitude } = inp.params;
  const sp = Math.abs(spacing) > 1e-9 ? Math.abs(spacing) : 1e-9;
  const b = sp / TAU;
  const R = Math.max(0, radius);
  for (let i = 0; i < inp.count; i++) {
    const s = Math.max(0, inp.order[i]) * sp;
    const t = (-R + Math.sqrt(R * R + 2 * b * s)) / b;
    const th = t + rotation * DEG;
    const r = R + b * t + inp.radial[i] * amplitude;
    finish(inp, i, r * Math.cos(th), r * Math.sin(th), 0, out);
  }
}

function cylindrical(inp: LayoutInput, out: Float32Array): void {
  const { spacing, radius, rotation, twist, amplitude } = inp.params;
  const W = resolveWidth('cylindrical', inp.params.width, inp.count);
  const layers = Math.max(1, Math.ceil(inp.count / W));
  for (let i = 0; i < inp.count; i++) {
    const o = inp.order[i];
    const layer = Math.floor(o / W);
    const th = (TAU * mod(o, W)) / W + rotation * DEG + layer * twist * DEG;
    const r = radius + inp.radial[i] * amplitude;
    const h = -(layer - (layers - 1) / 2) * spacing;
    finish(inp, i, r * Math.cos(th), h, r * Math.sin(th), out);
  }
}

/**
 * Spherical spiral with approximately equal spacing between neighbours:
 * φ = acos(1 − 2(o+½)/n) gives every unit an equal share of area,
 * θ = √(n·π)·φ winds the path so that adjacent turns are as far apart as
 * adjacent units.
 */
function spherical(inp: LayoutInput, out: Float32Array): void {
  const { radius, rotation, amplitude } = inp.params;
  const n = Math.max(1, inp.count);
  const k = Math.sqrt(n * Math.PI);
  for (let i = 0; i < inp.count; i++) {
    const o = inp.order[i];
    const u = Math.min(1, Math.max(0, (o + 0.5) / n));
    const phi = Math.acos(1 - 2 * u);
    const th = k * phi + rotation * DEG;
    const r = radius + inp.radial[i] * amplitude;
    const sp = Math.sin(phi);
    finish(inp, i, r * sp * Math.cos(th), r * Math.cos(phi), r * sp * Math.sin(th), out);
  }
}

function cubic(inp: LayoutInput, out: Float32Array): void {
  const { spacing, rotation, twist } = inp.params;
  const W = resolveWidth('cubic', inp.params.width, inp.count);
  const layers = Math.max(1, Math.ceil(inp.count / (W * W)));
  for (let i = 0; i < inp.count; i++) {
    const o = inp.order[i];
    const cx = mod(o, W);
    const rest = Math.floor(o / W);
    const cz = mod(rest, W);
    const layer = Math.floor(rest / W);
    const gx = (cx - (W - 1) / 2) * spacing;
    const gz = (cz - (W - 1) / 2) * spacing;
    const gy = -(layer - (layers - 1) / 2) * spacing;
    const a = rotation * DEG + layer * twist * DEG;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    finish(inp, i, gx * ca - gz * sa, gy, gx * sa + gz * ca, out);
  }
}

export const LAYOUTS: Record<LayoutId, LayoutDef> = {
  linear: { id: 'linear', label: 'Linear', dims: 1, usesRadial: false, usesWidth: false, fn: linear, rule: 'x = (o − c)·spacing, rotated in XY' },
  grid: { id: 'grid', label: 'Cartesian Grid', dims: 2, usesRadial: false, usesWidth: true, fn: grid, rule: 'col = o mod W, row = ⌊o/W⌋' },
  polar: { id: 'polar', label: 'Polar', dims: 2, usesRadial: true, usesWidth: true, fn: polar, rule: 'θ = 2π(o mod W)/W, r = R + ⌊o/W⌋·spacing' },
  spiral: { id: 'spiral', label: 'Spiral', dims: 2, usesRadial: true, usesWidth: false, fn: spiral, rule: 'r = R + spacing·θ/2π, arc step = spacing' },
  cylindrical: { id: 'cylindrical', label: 'Cylindrical', dims: 3, usesRadial: true, usesWidth: true, fn: cylindrical, rule: 'θ = 2π(o mod W)/W, h = ⌊o/W⌋·spacing, r = R' },
  spherical: { id: 'spherical', label: 'Spherical', dims: 3, usesRadial: true, usesWidth: false, fn: spherical, rule: 'φ = acos(1 − 2(o+½)/n), θ = √(nπ)·φ, r = R' },
  cubic: { id: 'cubic', label: 'Cubic Grid', dims: 3, usesRadial: false, usesWidth: true, fn: cubic, rule: 'x = o mod W, z = ⌊o/W⌋ mod W, y = ⌊o/W²⌋' },
};

export const LAYOUT_IDS = Object.keys(LAYOUTS) as LayoutId[];
