/**
 * The four encoding values used as independent spatial axes: P = (S, C, R, D).
 * Axes carry no meaning beyond their definition in the encoding engine.
 */
export const AXES = ['S', 'C', 'R', 'D'] as const;
export type AxisId = (typeof AXES)[number];

export const AXIS_INDEX: Record<AxisId, number> = { S: 0, C: 1, R: 2, D: 3 };

/** The six coordinate planes of 4D rotation. */
export const PLANES = ['SC', 'SR', 'SD', 'CR', 'CD', 'RD'] as const;
export type PlaneId = (typeof PLANES)[number];

export const PLANE_AXES: Record<PlaneId, [number, number]> = {
  SC: [0, 1],
  SR: [0, 2],
  SD: [0, 3],
  CR: [1, 2],
  CD: [1, 3],
  RD: [2, 3],
};

/** Default application order: the vector is rotated in SC first, RD last. */
export const DEFAULT_ORDER: readonly PlaneId[] = PLANES;

export function isPlaneOrder(v: unknown): v is PlaneId[] {
  return Array.isArray(v) && v.length === 6 && PLANES.every((p) => v.includes(p));
}
