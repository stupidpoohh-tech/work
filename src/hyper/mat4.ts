/**
 * 4-component vectors and 4×4 matrices (row-major Float64Array(16)).
 * m[r*4 + c] is row r, column c. Vectors are columns: v' = M · v.
 */
export type Vec4 = Float64Array; // length 4
export type Mat4 = Float64Array; // length 16

export function vec4(x = 0, y = 0, z = 0, w = 0): Vec4 {
  return Float64Array.of(x, y, z, w);
}

export function identity4(out: Mat4 = new Float64Array(16)): Mat4 {
  out.fill(0);
  out[0] = out[5] = out[10] = out[15] = 1;
  return out;
}

/** out = a · b (safe when out aliases a or b). */
export function multiply4(a: Mat4, b: Mat4, out: Mat4 = new Float64Array(16)): Mat4 {
  const t = new Float64Array(16);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[r * 4 + k] * b[k * 4 + c];
      t[r * 4 + c] = s;
    }
  }
  out.set(t);
  return out;
}

export function transpose4(m: Mat4, out: Mat4 = new Float64Array(16)): Mat4 {
  const t = new Float64Array(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) t[c * 4 + r] = m[r * 4 + c];
  out.set(t);
  return out;
}

/** out = M · v */
export function transformVec4(m: Mat4, v: Vec4, out: Vec4 = new Float64Array(4)): Vec4 {
  const x = v[0], y = v[1], z = v[2], w = v[3];
  out[0] = m[0] * x + m[1] * y + m[2] * z + m[3] * w;
  out[1] = m[4] * x + m[5] * y + m[6] * z + m[7] * w;
  out[2] = m[8] * x + m[9] * y + m[10] * z + m[11] * w;
  out[3] = m[12] * x + m[13] * y + m[14] * z + m[15] * w;
  return out;
}

/** Apply M to `count` packed 4-vectors (src and dst: length 4·count). */
export function transformPoints4(m: Mat4, src: Float64Array, dst: Float64Array, count: number): Float64Array {
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8, m9, m10, m11, m12, m13, m14, m15] = m;
  for (let i = 0, j = 0; i < count; i++, j += 4) {
    const x = src[j], y = src[j + 1], z = src[j + 2], w = src[j + 3];
    dst[j] = m0 * x + m1 * y + m2 * z + m3 * w;
    dst[j + 1] = m4 * x + m5 * y + m6 * z + m7 * w;
    dst[j + 2] = m8 * x + m9 * y + m10 * z + m11 * w;
    dst[j + 3] = m12 * x + m13 * y + m14 * z + m15 * w;
  }
  return dst;
}

export function length4(v: ArrayLike<number>, offset = 0): number {
  return Math.hypot(v[offset], v[offset + 1], v[offset + 2], v[offset + 3]);
}
