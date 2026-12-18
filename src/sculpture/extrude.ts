import { ShapeUtils, Vector2 } from 'three';
import { MeshBuilder } from './mesh';
import type { Mesh } from './mesh';
import type { Loop, Shape2D } from './contours2d';

/**
 * Extrusion of planar shapes into closed prisms (z0 < z1).
 * Caps are triangulated (ear clipping, holes bridged) and share their
 * boundary vertices with the side walls, so each prism is closed and
 * 2-manifold. `map` places the planar coordinates in space.
 */
export function extrudeShapes(
  shapes: Shape2D[],
  z0: number,
  z1: number,
  map: (x: number, y: number, z: number) => [number, number, number] = (x, y, z) => [x, y, z],
): Mesh {
  const b = new MeshBuilder(1024, 2048);
  for (const s of shapes) {
    const loops: Loop[] = [s.outer, ...s.holes];
    const base: number[] = [];
    // vertices: bottom then top for every loop point
    const contour: Vector2[] = [];
    const holes: Vector2[][] = [];
    loops.forEach((l, li) => {
      const n = l.length / 2;
      base.push(b.vertexCount);
      const pts: Vector2[] = [];
      for (let k = 0; k < n; k++) {
        b.vertex(...map(l[2 * k], l[2 * k + 1], z0));
        b.vertex(...map(l[2 * k], l[2 * k + 1], z1));
        pts.push(new Vector2(l[2 * k], l[2 * k + 1]));
      }
      if (li === 0) contour.push(...pts);
      else holes.push(pts);
      // side walls: loop has the solid on its left → outward is on the right
      for (let k = 0; k < n; k++) {
        const j = (k + 1) % n;
        const a0 = base[li] + 2 * k, a1 = a0 + 1, b0 = base[li] + 2 * j, b1 = b0 + 1;
        b.tri(a0, b0, b1);
        b.tri(a0, b1, a1);
      }
    });
    const flat = [contour, ...holes];
    const index = (k: number): number => {
      let off = k;
      for (let li = 0; li < flat.length; li++) {
        if (off < flat[li].length) return base[li] + 2 * off;
        off -= flat[li].length;
      }
      return -1;
    };
    const all = flat.flat();
    for (const [p, q, r] of ShapeUtils.triangulateShape(contour, holes)) {
      const ccw = (all[q].x - all[p].x) * (all[r].y - all[p].y) - (all[q].y - all[p].y) * (all[r].x - all[p].x) > 0;
      const [a, c] = ccw ? [q, r] : [r, q];
      b.tri(index(p) + 1, index(a) + 1, index(c) + 1); // top, facing +z
      b.tri(index(p), index(c), index(a)); // bottom, facing −z
    }
  }
  return b.build();
}
