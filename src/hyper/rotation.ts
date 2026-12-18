import { PLANE_AXES, PLANES } from './axes';
import type { PlaneId } from './axes';
import { identity4, multiply4 } from './mat4';
import type { Mat4 } from './mat4';

const DEG = Math.PI / 180;

/**
 * Rotation in the coordinate plane (a, b) by `deg` degrees:
 *   a' = a·cosθ − b·sinθ
 *   b' = a·sinθ + b·cosθ
 * The other two coordinates are unchanged.
 */
export function planeRotation(plane: PlaneId, deg: number, out: Mat4 = new Float64Array(16)): Mat4 {
  const [a, b] = PLANE_AXES[plane];
  identity4(out);
  const th = deg * DEG;
  const c = Math.cos(th);
  const s = Math.sin(th);
  out[a * 4 + a] = c;
  out[a * 4 + b] = -s;
  out[b * 4 + a] = s;
  out[b * 4 + b] = c;
  return out;
}

export type PlaneAngles = Record<PlaneId, number>;

export function anglesFromArray(a: readonly number[]): PlaneAngles {
  return Object.fromEntries(PLANES.map((p, i) => [p, a[i] ?? 0])) as PlaneAngles;
}

/**
 * Compose the six plane rotations in the given application order.
 * With order [p1, …, p6] the vector is rotated by p1 first:
 *   M = R(p6) · … · R(p2) · R(p1)
 * The matrix is rebuilt from the angles every time (no incremental updates),
 * so rotating for any length of time accumulates no error.
 */
export function composeRotation(angles: PlaneAngles, order: readonly PlaneId[], out: Mat4 = new Float64Array(16)): Mat4 {
  identity4(out);
  const r = new Float64Array(16);
  for (const p of order) {
    planeRotation(p, angles[p], r);
    multiply4(r, out, out);
  }
  return out;
}

/** Wrap an angle in degrees to [-180, 180). */
export function wrapDeg(d: number): number {
  return ((((d + 180) % 360) + 360) % 360) - 180;
}
