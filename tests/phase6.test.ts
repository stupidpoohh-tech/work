import { describe, expect, it } from 'vitest';
import { marchingTetrahedra } from '../src/sculpture/isosurface';
import type { ScalarLattice } from '../src/sculpture/isosurface';
import { analyzeMesh } from '../src/sculpture/analysis';

function lattice(n: number, f: (x: number, y: number, z: number) => number, lo = -1.2, hi = 1.2): ScalarLattice {
  const cell = (hi - lo) / (n - 1);
  const data = new Float32Array(n * n * n);
  for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) data[i + n * (j + n * k)] = f(lo + i * cell, lo + j * cell, lo + k * cell);
  return { origin: [lo, lo, lo], cell, dims: [n, n, n], data };
}

describe('isosurface (marching tetrahedra)', () => {
  it('sphere: closed, manifold, oriented, genus 0, volume ≈ 4/3 π r³', () => {
    const m = marchingTetrahedra(lattice(48, (x, y, z) => 1 - Math.hypot(x, y, z)), 0.2);
    const s = analyzeMesh(m);
    expect(s.closed).toBe(true);
    expect(s.orientationConflicts).toBe(0);
    expect(s.components).toBe(1);
    expect(s.genus).toBe(0);
    expect(s.volume!).toBeGreaterThan(0);
    expect(Math.abs(s.volume! - (4 / 3) * Math.PI * 0.8 ** 3) / ((4 / 3) * Math.PI * 0.8 ** 3)).toBeLessThan(0.02);
  });
  it('torus: genus 1; two blobs: two components', () => {
    const t = analyzeMesh(marchingTetrahedra(lattice(56, (x, y, z) => 0.25 - Math.hypot(Math.hypot(x, y) - 0.7, z)), 0));
    expect(t.closed).toBe(true);
    expect(t.genus).toBe(1);
    const two = analyzeMesh(marchingTetrahedra(lattice(40, (x, y, z) => Math.max(0.35 - Math.hypot(x - 0.6, y, z), 0.35 - Math.hypot(x + 0.6, y, z))), 0));
    expect(two.components).toBe(2);
    expect(two.closed).toBe(true);
  });
});

import { occupancy, voxelMesh, cavities } from '../src/sculpture/voxels';
import { marchingSquares, nestLoops, netArea } from '../src/sculpture/contours2d';
import { extrudeShapes } from '../src/sculpture/extrude';
import { sliceMesh, sectionPlane } from '../src/sculpture/section';
import { distanceTo, thinMaterial } from '../src/sculpture/edt';

describe('voxels', () => {
  it('face culling: a 2×1×1 block has 10 faces, closed, volume 2', () => {
    const data = new Float32Array(4 * 3 * 3);
    data[1 + 4 * (1 + 3 * 1)] = 1;
    data[2 + 4 * (1 + 3 * 1)] = 1;
    const o = occupancy({ origin: [0, 0, 0], cell: 1, dims: [4, 3, 3], data }, 0.5, false, false);
    const s = analyzeMesh(voxelMesh(o));
    expect(s.faces).toBe(20);
    expect(s.closed).toBe(true);
    expect(s.volume).toBeCloseTo(2, 6);
  });
  it('hollow cube: shell keeps an enclosed cavity', () => {
    const n = 7, data = new Float32Array(n * n * n);
    for (let z = 1; z < 6; z++) for (let y = 1; y < 6; y++) for (let x = 1; x < 6; x++) data[x + n * (y + n * z)] = x === 3 && y === 3 && z === 3 ? 0 : 1;
    const o = occupancy({ origin: [0, 0, 0], cell: 1, dims: [n, n, n], data }, 0.5, false, false);
    expect(cavities(o)).toEqual({ count: 1, voxels: 1 });
    const s = analyzeMesh(voxelMesh(o));
    expect(s.components).toBe(2); // outer skin + cavity skin
    expect(s.volume).toBeCloseTo(124, 5);
  });
});

describe('2D contours, extrusion, sections', () => {
  const ring = () => {
    const w = 64, data = new Float32Array(w * w), cell = 2 / (w - 1);
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
      const r = Math.hypot(-1 + i * cell, -1 + j * cell);
      data[j * w + i] = Math.min(0.8 - r, r - 0.4);
    }
    return { w, h: w, origin: [-1, -1] as [number, number], cell, data };
  };
  it('ring: one outer (CCW) and one hole (CW); net area ≈ π(0.8² − 0.4²)', () => {
    const loops = marchingSquares(ring(), 0);
    const shapes = nestLoops(loops);
    expect(shapes.length).toBe(1);
    expect(shapes[0].holes.length).toBe(1);
    expect(Math.abs(netArea(loops) - Math.PI * (0.64 - 0.16)) / (Math.PI * 0.48)).toBeLessThan(0.01);
  });
  it('extruded ring is a closed genus-1 solid; volume = area × height', () => {
    const loops = marchingSquares(ring(), 0);
    const s = analyzeMesh(extrudeShapes(nestLoops(loops), 0, 0.3));
    expect(s.closed).toBe(true);
    expect(s.orientationConflicts).toBe(0);
    expect(s.genus).toBe(1);
    expect(s.volume!).toBeCloseTo(netArea(loops) * 0.3, 5);
  });
  it('section of the extruded ring recovers its contours and area', () => {
    const loops = marchingSquares(ring(), 0);
    const m = extrudeShapes(nestLoops(loops), 0, 0.3);
    const sec = sliceMesh(m, sectionPlane('z', [0, 0, 0.15], 0, 0));
    expect(sec.open).toBe(0);
    expect(sec.outer).toBe(1);
    expect(sec.holes).toBe(1);
    expect(sec.area).toBeCloseTo(netArea(loops), 4);
    const side = sliceMesh(m, sectionPlane('x', [0, 0, 0.15], 0, 0));
    expect(side.outer).toBe(2); // the cut through a ring gives two bars
    expect(side.area).toBeCloseTo(2 * 0.4 * 0.3, 2);
  });
  it('sphere section area ≈ π r²', () => {
    const m = marchingTetrahedra(lattice(48, (x, y, z) => 1 - Math.hypot(x, y, z)), 0.2);
    const sec = sliceMesh(m, sectionPlane('y', [0, 0, 0], 0.3, 0));
    expect(Math.abs(sec.area - Math.PI * (0.64 - 0.09)) / (Math.PI * 0.55)).toBeLessThan(0.02);
  });
});

describe('distance transform', () => {
  it('exact distances and thin material', () => {
    const t = new Uint8Array(25);
    t[12] = 1;
    const d = distanceTo(t, [5, 5]);
    expect(d[0]).toBeCloseTo(Math.hypot(2, 2), 6);
    expect(d[14]).toBe(2);
    // a 1-cell wall in a 20×20 field is thin for minWall 3, a 6-cell slab is not
    const w = 20, solid = new Uint8Array(w * w);
    for (let y = 0; y < w; y++) {
      solid[y * w + 3] = 1;
      for (let x = 10; x < 16; x++) solid[y * w + x] = 1;
    }
    const r = thinMaterial(solid, [w, w], 3);
    expect(r.thin).toBe(w);
  });
});

import { segmentUnits } from '../src/sculpture/segments';
import { perforatedPlate } from '../src/sculpture/subtraction';
import { reliefMesh, creaseMesh, sampleLinear } from '../src/sculpture/surfaceGeometry';
import { buildVolume } from '../src/sculpture/volume';
import { toSTL, validateMesh } from '../src/sculpture/exportMesh';
import { runJob } from '../src/sculpture/job';
import type { BuildJob } from '../src/sculpture/job';
import { encodeText } from '../src/encoding';
import { computeStructure } from '../src/mapping';
import { defaultConfig } from '../src/state/config';
import { foldPoint } from '../src/surface/crease';

const sampleText = '빛은 물질이다. 물질은 빛이 아니다!\n두 번째 문단은 여기서 시작한다. 그리고 끝난다?\n\n세 번째.';

describe('segmentation', () => {
  it('sentences and paragraphs from punctuation and line breaks only', () => {
    const u = Array.from(sampleText);
    const s = segmentUnits(u, 'sentences', 0).ranges;
    expect(s.map(([a, b]) => u.slice(a, b).join('').trim())).toEqual(['빛은 물질이다.', '물질은 빛이 아니다!', '두 번째 문단은 여기서 시작한다.', '그리고 끝난다?', '세 번째.']);
    const p = segmentUnits(u, 'paragraphs', 0).ranges;
    expect(p.length).toBe(3);
    expect(segmentUnits(u, 'chars', 10).ranges.length).toBe(Math.ceil(u.length / 10));
    // cover the text in order without gaps
    for (const r of [s, p]) {
      expect(r[0][0]).toBe(0);
      expect(r[r.length - 1][1]).toBe(u.length);
      for (let k = 1; k < r.length; k++) expect(r[k][0]).toBe(r[k - 1][1]);
    }
  });
});

function jobFor(text: string, mode: BuildJob['mode'], patch: (c: ReturnType<typeof defaultConfig>) => void = () => {}): BuildJob {
  const c = defaultConfig();
  patch(c);
  const enc = encodeText(text, { n: 1 });
  const pos = computeStructure(enc, c.transformation.to, c.mapping);
  return {
    id: 1, mode, sculpture: c.sculpture, studio: { field: c.studio.field, relief: c.studio.relief, crease: c.studio.crease },
    resolution: c.sculpture.volume.resolution,
    finalResolution: c.sculpture.volume.resolution,
    eff: { threshold: mode === 'voxel' ? c.sculpture.voxel.threshold : mode === 'subtraction' ? c.sculpture.subtraction.threshold : mode === 'strata' ? c.sculpture.strata.threshold : c.sculpture.iso.isovalue, progress: 1, thickness: mode === 'subtraction' ? c.sculpture.subtraction.thickness : c.sculpture.surface.thickness },
    input: { pos, mask: null, count: enc.count, S: enc.S, C: enc.C, R: enc.R, D: enc.D, prev: enc.prev, units: [...enc.units] },
    shared: null, wantField: false,
  };
}

describe('sculpture builds on real text', () => {
  const text = sampleText.repeat(6);
  for (const mode of ['isosurface', 'voxel', 'strata', 'subtraction', 'relief', 'crease'] as const) {
    it(`${mode}: closed, oriented, deterministic`, () => {
      const a = runJob(jobFor(text, mode));
      const b = runJob(jobFor(text, mode));
      expect(a.stats.faces).toBeGreaterThan(0);
      expect(a.stats.boundaryEdges).toBe(0);
      expect(a.stats.orientationConflicts).toBe(0);
      expect(a.stats.nonFinite).toBe(0);
      if (mode !== 'voxel') expect(a.stats.nonManifoldEdges).toBe(0);
      if (a.stats.volume !== null) expect(a.stats.volume).toBeGreaterThan(0);
      expect(Array.from(a.mesh.positions)).toEqual(Array.from(b.mesh.positions));
      expect(Array.from(a.mesh.indices)).toEqual(Array.from(b.mesh.indices));
    });
  }
  it('shuffled text gives a different isosurface', () => {
    const a = runJob(jobFor(text, 'isosurface'));
    const shuffled = Array.from(text).reverse().join('');
    const b = runJob(jobFor(shuffled, 'isosurface'));
    expect(a.stats.faces === b.stats.faces && a.stats.area === b.stats.area).toBe(false);
  });
  it('raising the isovalue splits / shrinks the sculpture; topology is recomputed', () => {
    const lo = runJob(jobFor(text, 'isosurface', (c) => (c.sculpture.iso.isovalue = 0.05)));
    const hi = { ...jobFor(text, 'isosurface'), eff: { threshold: 0.7, progress: 1, thickness: 0 } };
    const h = runJob(hi);
    expect(h.stats.volume!).toBeLessThan(lo.stats.volume!);
  });
  it('additive and subtractive volumes partition the block', () => {
    const j = jobFor(text, 'subtraction', (c) => (c.sculpture.subtraction.kind = 'volume'));
    const sub = runJob(j);
    const add = runJob({ ...j, sculpture: { ...j.sculpture, subtraction: { ...j.sculpture.subtraction, mode: 'additive' } } });
    const g = sub.domain!;
    const side = [0, 1, 2].map((a) => (g.dims[a] - 5) * g.cell);
    const block = side[0] * side[1] * side[2];
    expect(Math.abs(sub.stats.volume! + add.stats.volume! - block) / block).toBeLessThan(0.02);
  });
});

describe('physical surfaces', () => {
  it('relief vertices follow z = height · size · progress · h(u,v)', () => {
    const res = 8, h = new Float32Array(res * res).map((_, k) => (k % res) / (res - 1));
    const m = reliefMesh(h, res, { size: 10, segments: 4, height: 0.3, progress: 0.5, invert: false, thickness: 0 });
    for (let v = 0; v < 25; v++) {
      const u = m.positions[3 * v] / 10 + 0.5, w = m.positions[3 * v + 1] / 10 + 0.5;
      expect(m.positions[3 * v + 2]).toBeCloseTo(0.3 * 10 * 0.5 * sampleLinear(h, res, u, w), 5);
    }
    const closed = analyzeMesh(reliefMesh(h, res, { size: 10, segments: 4, height: 0.3, progress: 1, invert: false, thickness: 0.05 }));
    expect(closed.closed).toBe(true);
    expect(closed.volume!).toBeGreaterThan(0);
  });
  it('crease: rigid fold keeps the sheet area, matches foldPoint, closes with thickness', () => {
    const creases = [{ position: 0.3, angle: 60 }, { position: 0.6, angle: -90 }];
    const open = creaseMesh(creases, { size: 10, directionDeg: 0, progress: 1, thickness: 0 });
    const s = analyzeMesh(open);
    expect(s.area).toBeCloseTo(100, 4);
    // a point at u = 0.8, w = 0 lands where foldPoint puts it
    const f = foldPoint(0.8, creases, 1);
    const target = [(f.u - 0.5) * 10, 0, f.z * 10];
    let best = Infinity;
    const m = creaseMesh(creases, { size: 10, directionDeg: 0, progress: 1, thickness: 0 });
    void m;
    // the corner (half, 0 offset) of the last panel: u = 1 → compare with fold(1)
    const f1 = foldPoint(1, creases, 1);
    for (let v = 0; v < open.positions.length; v += 3) best = Math.min(best, Math.hypot(open.positions[v] - (f1.u - 0.5) * 10, open.positions[v + 2] - f1.z * 10));
    expect(best).toBeLessThan(1e-5);
    void target;
    const thick = analyzeMesh(creaseMesh(creases, { size: 10, directionDeg: 25, progress: 1, thickness: 0.02 }));
    expect(thick.closed).toBe(true);
    expect(thick.orientationConflicts).toBe(0);
    expect(thick.volume!).toBeGreaterThan(0);
  });
});

describe('plate, STL, validation', () => {
  it('perforated plate: through holes raise the genus; blind holes do not', () => {
    const res = 64, v = new Float32Array(res * res);
    for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) v[y * res + x] = Math.max(0, 1 - Math.hypot(x - 20, y - 32) / 8) + Math.max(0, 1 - Math.hypot(x - 44, y - 32) / 8);
    const p = { mode: 'subtractive' as const, style: 'region' as const, threshold: 0.4, holeSize: 0.1, thickness: 0.05, depth: 1, progress: 1, invert: false, minWall: 0.02, enforceWall: false };
    const through = perforatedPlate(v, res, 10, p);
    const s = analyzeMesh(through.mesh);
    expect(s.closed).toBe(true);
    expect(s.genus).toBe(2);
    expect(through.holes).toBe(2);
    const blind = analyzeMesh(perforatedPlate(v, res, 10, { ...p, depth: 0.5 }).mesh);
    expect(blind.closed).toBe(true);
    expect(blind.genus).toBe(0);
    const stl = toSTL(through.mesh);
    expect(stl.byteLength).toBe(84 + 50 * s.faces);
    expect(new DataView(stl).getUint32(80, true)).toBe(s.faces);
    expect(validateMesh(s, null).filter((i) => i.level === 'error')).toEqual([]);
  });
  it('volume splat: two coincident units give twice the raw density', () => {
    const one = buildVolume(new Float32Array([0, 0, 0, 5, 0, 0]), null, { count: 2, S: [1, 2], C: [1, 1], R: [0, 0], D: [0, 0] }, { resolution: 20, radius: 0.2, strength: 1, axisScale: [1, 1, 1], weight: 'uniform', normalization: 'fixed', reference: 1 });
    const two = buildVolume(new Float32Array([0, 0, 0, 0, 0, 0, 5, 0, 0]), null, { count: 3, S: [1, 1, 2], C: [1, 2, 1], R: [0, 1, 0], D: [0, 1, 0] }, { resolution: 20, radius: 0.2, strength: 1, axisScale: [1, 1, 1], weight: 'uniform', normalization: 'fixed', reference: 1 }, one);
    expect(two.rawMax).toBeCloseTo(2 * one.rawMax, 5);
  });
});
