import { AXES, AXIS_INDEX } from './axes';
import type { AxisId } from './axes';

/**
 * 4D projection engine.
 *
 *  4d-3d     4D → 3D: three axes kept, one axis (`drop`) excluded.
 *            orthographic: (a, b, c) of the kept axes.
 *            perspective:  factor = distance / (distance − w), w = dropped
 *                          coordinate; (a, b, c)·factor. Points with
 *                          distance − w < nearClip are not projectable: they
 *                          are excluded (mask = 0) and counted, never moved.
 *  4d-2d     4D → 2D directly onto two chosen axes (orthographic), z = 0.
 *  4d-3d-2d  Same 4D → 3D result, observed through the 3D camera
 *            (the camera performs the second projection).
 */
export type ProjectionKind = '4d-3d' | '4d-2d' | '4d-3d-2d';
export type ProjectionMethod4 = 'orthographic' | 'perspective';

export interface Projection4Settings {
  kind: ProjectionKind;
  method: ProjectionMethod4;
  /** Axis excluded in 4D → 3D. */
  drop: AxisId;
  /** Axes kept in 4D → 2D (x, y). */
  axes2d: [AxisId, AxisId];
  /** Distance of the 4D eye from the origin along the dropped axis. */
  distance: number;
  /** Minimum distance − w; closer points are excluded. */
  nearClip: number;
  /** Uniform display scale applied after projection. */
  displayScale: number;
}

export interface ProjectionBuffers {
  /** xyz per unit (length 3·count). Always finite. */
  pos: Float32Array;
  /** 1 = projected, 0 = excluded from the observable range. */
  mask: Uint8Array;
  /** Coordinates not used spatially (length 2·count; second is 0 for 4D → 3D). */
  hidden: Float32Array;
}

export interface ProjectionResult {
  visible: number;
  clipped: number;
  /** Axes that form x, y, z (z absent in 2D). */
  kept: AxisId[];
  /** Axes excluded from the spatial result. */
  excluded: AxisId[];
}

export function allocProjection(count: number): ProjectionBuffers {
  return { pos: new Float32Array(count * 3), mask: new Uint8Array(count), hidden: new Float32Array(count * 2) };
}

export function keptAxes(s: Projection4Settings): { kept: AxisId[]; excluded: AxisId[] } {
  if (s.kind === '4d-2d') {
    const [a, b] = s.axes2d[0] === s.axes2d[1] ? [s.axes2d[0], AXES.find((x) => x !== s.axes2d[0])!] : s.axes2d;
    return { kept: [a, b], excluded: AXES.filter((x) => x !== a && x !== b) };
  }
  return { kept: AXES.filter((x) => x !== s.drop), excluded: [s.drop] };
}

export function project4(rot: Float64Array, count: number, s: Projection4Settings, out: ProjectionBuffers): ProjectionResult {
  const { kept, excluded } = keptAxes(s);
  const k = kept.map((a) => AXIS_INDEX[a]);
  const h = excluded.map((a) => AXIS_INDEX[a]);
  const sc = s.displayScale;
  const { pos, mask, hidden } = out;
  let clipped = 0;

  if (s.kind === '4d-2d') {
    for (let i = 0; i < count; i++) {
      const j = 4 * i;
      pos[3 * i] = rot[j + k[0]] * sc;
      pos[3 * i + 1] = rot[j + k[1]] * sc;
      pos[3 * i + 2] = 0;
      hidden[2 * i] = rot[j + h[0]];
      hidden[2 * i + 1] = rot[j + h[1]];
      mask[i] = 1;
    }
    return { visible: count, clipped: 0, kept, excluded };
  }

  const persp = s.method === 'perspective';
  const d = s.distance;
  const near = Math.max(1e-9, s.nearClip);
  for (let i = 0; i < count; i++) {
    const j = 4 * i;
    const w = rot[j + h[0]];
    hidden[2 * i] = w;
    hidden[2 * i + 1] = 0;
    let f = 1;
    if (persp) {
      const den = d - w;
      if (!(den >= near)) {
        // Not projectable: excluded from the observable range, position left at the origin and never drawn.
        mask[i] = 0;
        pos[3 * i] = pos[3 * i + 1] = pos[3 * i + 2] = 0;
        clipped++;
        continue;
      }
      f = d / den;
    }
    const x = rot[j + k[0]] * f * sc;
    const y = rot[j + k[1]] * f * sc;
    const z = rot[j + k[2]] * f * sc;
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
      pos[3 * i] = x;
      pos[3 * i + 1] = y;
      pos[3 * i + 2] = z;
      mask[i] = 1;
    } else {
      mask[i] = 0;
      pos[3 * i] = pos[3 * i + 1] = pos[3 * i + 2] = 0;
      clipped++;
    }
  }
  return { visible: count - clipped, clipped, kept, excluded };
}
