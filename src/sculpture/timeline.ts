import type { SculptMode, SculptureConfig } from '../state/config';

/**
 * Materialization timeline (Phase 6 §8): maps t ∈ [0,1] to the parameters a
 * build uses. Nothing is interpolated between meshes: every t produces a
 * fresh build from its own parameters, so merging / splitting happens only
 * when the mathematics says so.
 *
 *  build      voxel / isosurface   points (t < .3) → density field (.15–.8) → material,
 *                                  threshold = mix(1, θ, (t − .6)/.4) for t ≥ .6
 *             strata               assembly progress = t (layers placed in text order)
 *             subtraction          removal progress = t (closed block → perforated)
 *             relief / crease      t ≤ .6: deformation t/.6, no thickness;
 *                                  t > .6: thickness grows to its value
 *  threshold  threshold / isovalue = mix(from, to, t)
 *  section    the cutting plane sweeps from −1 to +1 across the bounds
 */
export interface Effective {
  threshold: number;
  progress: number;
  thickness: number;
  points: number;
  field: number;
  mesh: boolean;
  /** Section sweep position in [−1, 1], or null. */
  section: number | null;
}

export function baseThreshold(sc: SculptureConfig, mode: SculptMode): number {
  switch (mode) {
    case 'voxel':
      return sc.voxel.threshold;
    case 'isosurface':
      return sc.iso.isovalue;
    case 'strata':
      return sc.strata.threshold;
    case 'subtraction':
      return sc.subtraction.threshold;
    default:
      return 0;
  }
}

export function baseThickness(sc: SculptureConfig, mode: SculptMode): number {
  return mode === 'subtraction' ? sc.subtraction.thickness : sc.surface.thickness;
}

const clamp = (x: number) => Math.min(1, Math.max(0, x));

export function effective(sc: SculptureConfig, mode: SculptMode): Effective {
  const t = clamp(sc.timeline.t);
  const e: Effective = { threshold: baseThreshold(sc, mode), progress: 1, thickness: baseThickness(sc, mode), points: 0, field: 0, mesh: true, section: null };
  const p = sc.timeline.process;
  if (p === 'threshold') {
    e.threshold = sc.timeline.from + (sc.timeline.to - sc.timeline.from) * t;
    return e;
  }
  if (p === 'section') {
    e.section = -1 + 2 * t;
    return e;
  }
  switch (mode) {
    case 'voxel':
    case 'isosurface':
      if (t < 1) {
        e.points = t < 0.3 ? 1 : clamp(1 - (t - 0.3) / 0.3);
        e.field = t < 0.6 ? clamp((t - 0.15) / 0.3) : clamp(1 - (t - 0.6) / 0.2);
      }
      e.mesh = t >= 0.6;
      if (t < 1) e.threshold = 1 + (e.threshold - 1) * clamp((t - 0.6) / 0.4);
      break;
    case 'strata':
    case 'subtraction':
      e.progress = t;
      break;
    case 'relief':
    case 'crease':
      if (t <= 0.6) {
        e.progress = t / 0.6;
        e.thickness = 0;
      } else e.thickness *= (t - 0.6) / 0.4;
      break;
  }
  return e;
}
