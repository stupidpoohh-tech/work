/**
 * Indexed triangle mesh shared by every Phase 6 generator.
 * positions: xyz per vertex; indices: three vertex indices per triangle,
 * counter-clockwise seen from outside (outward normals).
 */
export interface Mesh {
  positions: Float32Array;
  indices: Uint32Array;
}

export const EMPTY_MESH = (): Mesh => ({ positions: new Float32Array(0), indices: new Uint32Array(0) });

/** Growable mesh builder. */
export class MeshBuilder {
  private p: Float32Array;
  private i: Uint32Array;
  vertexCount = 0;
  indexCount = 0;

  constructor(vertices = 1024, triangles = 2048) {
    this.p = new Float32Array(Math.max(3, vertices * 3));
    this.i = new Uint32Array(Math.max(3, triangles * 3));
  }

  vertex(x: number, y: number, z: number): number {
    if ((this.vertexCount + 1) * 3 > this.p.length) {
      const n = new Float32Array(this.p.length * 2);
      n.set(this.p);
      this.p = n;
    }
    const o = this.vertexCount * 3;
    this.p[o] = x;
    this.p[o + 1] = y;
    this.p[o + 2] = z;
    return this.vertexCount++;
  }

  positionOf(v: number): [number, number, number] {
    return [this.p[3 * v], this.p[3 * v + 1], this.p[3 * v + 2]];
  }

  tri(a: number, b: number, c: number): void {
    if (this.indexCount + 3 > this.i.length) {
      const n = new Uint32Array(this.i.length * 2);
      n.set(this.i);
      this.i = n;
    }
    this.i[this.indexCount++] = a;
    this.i[this.indexCount++] = b;
    this.i[this.indexCount++] = c;
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /** Append a whole mesh, optionally transformed by f(x,y,z) → [x,y,z]. */
  append(m: Mesh, f?: (x: number, y: number, z: number) => [number, number, number]): void {
    const base = this.vertexCount;
    for (let v = 0; v < m.positions.length; v += 3) {
      if (f) {
        const [x, y, z] = f(m.positions[v], m.positions[v + 1], m.positions[v + 2]);
        this.vertex(x, y, z);
      } else this.vertex(m.positions[v], m.positions[v + 1], m.positions[v + 2]);
    }
    for (let k = 0; k < m.indices.length; k += 3) this.tri(base + m.indices[k], base + m.indices[k + 1], base + m.indices[k + 2]);
  }

  build(): Mesh {
    return { positions: this.p.slice(0, this.vertexCount * 3), indices: this.i.slice(0, this.indexCount) };
  }
}

export function mergeMeshes(list: Mesh[]): Mesh {
  const b = new MeshBuilder(list.reduce((s, m) => s + m.positions.length / 3, 0) + 1, list.reduce((s, m) => s + m.indices.length / 3, 0) + 1);
  for (const m of list) b.append(m);
  return b.build();
}

export function boundsOfMesh(m: Mesh): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < m.positions.length; v += 3)
    for (let a = 0; a < 3; a++) {
      const x = m.positions[v + a];
      if (x < min[a]) min[a] = x;
      if (x > max[a]) max[a] = x;
    }
  if (min[0] === Infinity) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min, max };
}
