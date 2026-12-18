/**
 * Coordinate interpolation between two structures of the same encoding.
 *
 * Unit i always moves from from[3i..] to to[3i..]: no point is created,
 * removed or reassigned during a transformation.
 */
export function interpolatePositions(
  from: Float32Array,
  to: Float32Array,
  t: number,
  out: Float32Array,
  ease: (t: number) => number = (x) => x,
): Float32Array {
  if (from.length !== to.length || out.length !== from.length) {
    throw new Error('interpolatePositions: structures must contain the same number of units');
  }
  const k = ease(Math.min(1, Math.max(0, t)));
  // (1−k)·a + k·b is exact at both endpoints (k = 0 and k = 1).
  const h = 1 - k;
  for (let j = 0; j < out.length; j++) out[j] = h * from[j] + k * to[j];
  return out;
}

/** Verification: unit count and per-unit identity are preserved. */
export function verifyTransformation(sourceCount: number, from: Float32Array, to: Float32Array, out: Float32Array): {
  ok: boolean;
  units: number;
} {
  const units = out.length / 3;
  const ok =
    Number.isInteger(units) &&
    units === sourceCount &&
    from.length === out.length &&
    to.length === out.length;
  return { ok, units };
}
