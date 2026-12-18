import type { SculptMode, SculptureConfig, StudioConfig } from '../state/config';
import { densityCPU, autoDomain, toneValue } from '../shader/fieldMath';
import { smoothCPU } from '../shader/fieldEngine';
import { computeCreases } from '../surface/crease';
import { analyzeMesh } from './analysis';
import type { MeshStats } from './analysis';
import { marchingTetrahedra } from './isosurface';
import { EMPTY_MESH } from './mesh';
import type { Mesh } from './mesh';
import { clusterSimplify, gradientNormals, taubinSmooth, vertexNormals } from './meshOps';
import { buildStrata } from './strata';
import { perforatedPlate, subtractedVolume } from './subtraction';
import { creaseMesh, reliefMesh } from './surfaceGeometry';

const BLIND_RES = 96;
import { buildVolume, sampleVolume, scaledPoint, volumeDomain } from './volume';
import type { VolumeDomain, VolumeGrid } from './volume';
import { cavities, occupancy, voxelMesh } from './voxels';
import { thinMaterial } from './edt';

/** Everything a build needs; plain data (structured-clone safe). */
export interface BuildJob {
  id: number;
  mode: SculptMode;
  sculpture: SculptureConfig;
  studio: Pick<StudioConfig, 'field' | 'relief' | 'crease'>;
  /** Lattice resolution actually used (preview or final). */
  resolution: number;
  /** Resolution of the final (non-preview) build. */
  finalResolution: number;
  /** Effective parameters after the materialization timeline. */
  eff: { threshold: number; progress: number; thickness: number };
  input: {
    pos: Float32Array;
    mask: Uint8Array | null;
    count: number;
    S: Int32Array;
    C: Int32Array;
    R: Int32Array;
    D: Int32Array;
    prev: Int32Array;
    units: string[];
  };
  /** Shared basis imposed by another view (comparison). */
  shared: { domain: VolumeDomain | null; reference: number | null } | null;
  wantField: boolean;
}

export interface BuildResult {
  id: number;
  mode: SculptMode;
  mesh: Mesh;
  normals: Float32Array | null;
  shading: 'smooth' | 'flat';
  stats: MeshStats;
  /** Volume modes: occupancy grid (voxel) and the field lattice (if requested). */
  occ: { dims: [number, number, number]; origin: [number, number, number]; cell: number; occ: Uint8Array } | null;
  field: { dims: [number, number, number]; origin: [number, number, number]; cell: number; data: Float32Array } | null;
  domain: VolumeDomain | null;
  reference: number | null;
  rawMax: number | null;
  /** Analysis beyond the mesh. */
  cavities: { count: number; voxels: number } | null;
  thin: { thin: number; solid: number; cellSize: number; minWall: number } | null;
  occupancyRatio: number | null;
  layers: { start: number; end: number; z: number; area: number; outer: number; holes: number }[] | null;
  unitsInside: number | null;
  trace: string;
  rule: string;
  warnings: string[];
  ms: number;
}

export function runJob(job: BuildJob): BuildResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const sc = job.sculpture;
  const inp = job.input;
  const res: BuildResult = {
    id: job.id, mode: job.mode, mesh: EMPTY_MESH(), normals: null, shading: 'flat', stats: analyzeMesh(EMPTY_MESH()), occ: null, field: null,
    domain: null, reference: null, rawMax: null, cavities: null, thin: null, occupancyRatio: null, layers: null, unitsInside: null, trace: '', rule: '', warnings: [], ms: 0,
  };
  const enc = { count: inp.count, S: inp.S, C: inp.C, R: inp.R, D: inp.D };
  let grid: VolumeGrid | null = null;
  const volume = () => {
    const vp = { ...sc.volume, resolution: job.resolution };
    const dom = job.shared?.domain ?? volumeDomain(inp.pos, inp.mask, inp.count, vp);
    grid = buildVolume(inp.pos, inp.mask, enc, vp, dom, job.shared?.reference ?? null);
    res.domain = { origin: grid.origin, cell: grid.cell, dims: grid.dims, center: grid.center, h: grid.h };
    res.reference = grid.reference;
    res.rawMax = grid.rawMax;
    if (job.wantField) res.field = { dims: grid.dims, origin: grid.origin, cell: grid.cell, data: grid.data.slice() };
    return grid;
  };
  const insideCount = (g: VolumeGrid, iso: number) => {
    let n = 0, m = 0;
    for (let i = 0; i < inp.count; i++) {
      if (inp.mask && !inp.mask[i]) continue;
      m++;
      const p = scaledPoint(inp.pos, i, g.center, sc.volume.axisScale);
      if (sampleVolume(g, p[0], p[1], p[2]) > iso) n++;
    }
    return n / Math.max(1, m);
  };
  const lattice = `lattice ${job.resolution} cells/side`;
  switch (job.mode) {
    case 'isosurface': {
      const g = volume();
      const iso = job.eff.threshold;
      let m = marchingTetrahedra(g, iso);
      if (sc.iso.smoothing > 0) m = taubinSmooth(m, Math.floor(sc.iso.smoothing));
      if (sc.iso.simplify > 0) m = clusterSimplify(m, g.cell * (1 + sc.iso.simplify));
      res.mesh = m;
      res.shading = sc.iso.normals === 'flat' ? 'flat' : 'smooth';
      res.normals = sc.iso.normals === 'gradient' ? gradientNormals(m, g) : sc.iso.normals === 'smooth' ? vertexNormals(m) : null;
      const o = occupancy(g, iso + 1e-9, false, false);
      res.cavities = cavities(o);
      res.unitsInside = insideCount(g, iso);
      res.rule = `ρ(x) = Σ w·(1 − d²/h²)² / ref ; surface ρ = ${iso.toFixed(3)} (marching tetrahedra) · ${lattice}${sc.iso.smoothing ? ` · Taubin ×${sc.iso.smoothing}` : ''}${sc.iso.simplify ? ` · clustering ${(1 + sc.iso.simplify).toFixed(1)} cells` : ''}`;
      res.trace = 'many-to-one: every surface point mixes all units within h; units are not individually recoverable from the surface';
      break;
    }
    case 'voxel': {
      const g = volume();
      const thr = job.eff.threshold;
      const o = occupancy(g, thr, sc.voxel.invert, sc.voxel.fill === 'shell');
      res.occ = { dims: o.dims, origin: o.origin, cell: o.cell, occ: o.occ };
      res.mesh = voxelMesh(o);
      res.cavities = cavities(o);
      res.unitsInside = insideCount(g, thr);
      res.rule = `voxel(i,j,k) = [ρ ≥ ${thr.toFixed(3)}]${sc.voxel.invert ? ' inverted' : ''}${sc.voxel.fill === 'shell' ? ' · shell only' : ''} · ${o.count} voxels · ${lattice}`;
      res.trace = 'many-to-one: a voxel aggregates every unit within h of its centre';
      break;
    }
    case 'strata': {
      const st = sc.strata;
      const r = buildStrata(
        { pos: inp.pos, mask: inp.mask, count: inp.count, units: inp.units, S: inp.S, prev: inp.prev },
        { ...st, threshold: job.eff.threshold, progress: job.eff.progress, resolution: Math.min(st.resolution, Math.max(24, job.resolution * 2)) },
      );
      res.mesh = r.mesh;
      res.layers = r.layers.map(({ loops: _l, ...rest }) => rest);
      if (r.merged) res.warnings.push('more than 512 segments: neighbouring segments merged');
      res.rule = `${r.layers.length} layers (${st.split}${st.split === 'chars' ? ` × ${st.segmentLength}` : ''}) · section = {f_k > 0}, f_k from ${st.method}${st.loft ? ' · lofted (linear between layers, marching tetrahedra)' : ''}`;
      res.trace = 'one-to-one at layer level: layer k ← units [start, end) of segment k; inside a layer the section mixes its units';
      break;
    }
    case 'subtraction': {
      const sb = sc.subtraction;
      const sp = { ...sb, threshold: job.eff.threshold, progress: job.eff.progress, thickness: job.eff.thickness };
      if (sb.kind === 'plate') {
        // blind holes are built on a 3D lattice whose face count grows with res²: cap it
        const blind = sb.depth < 0.999 && sb.mode === 'subtractive';
        const pr = blind ? Math.min(sb.resolution, BLIND_RES) : sb.resolution;
        if (blind && sb.resolution > BLIND_RES) res.warnings.push(`blind holes: plate field computed at ${BLIND_RES}² (3D lattice)`);
        const f = studioField(job, pr);
        const r = perforatedPlate(f.tone, f.res, f.size, sp);
        res.mesh = r.mesh;
        res.thin = { ...r.thin, minWall: sb.minWall * f.size };
        res.rule = `plate ${f.size.toPrecision(4)} · thickness ${(sp.thickness * f.size).toPrecision(3)} · field ${f.res}² · ${sb.style === 'region' ? `holes = {v ≥ ${sp.threshold.toFixed(3)}}` : `hole grid ${sb.holeSize}`} · ${sb.mode} · depth ${sb.depth} · ${r.holes} hole contours`;
      } else {
        const g = volume();
        const r = subtractedVolume(g, sp);
        res.mesh = r.mesh;
        res.thin = { ...r.thin, minWall: sb.minWall };
        res.rule = `block ${sb.mode === 'subtractive' ? '∖' : '∩'} {ρ ≥ ${sp.threshold.toFixed(3)}} · depth ${sb.depth} · ${lattice}`;
      }
      res.trace = 'many-to-one: the removed region is a level set of the summed field';
      break;
    }
    case 'relief': {
      const f = studioField(job);
      res.mesh = reliefMesh(f.tone, f.res, {
        size: f.size, segments: sc.surface.resolution, height: job.studio.relief.height, progress: job.eff.progress, invert: job.studio.relief.invert, thickness: job.eff.thickness,
      });
      res.normals = vertexNormals(res.mesh);
      res.shading = 'smooth';
      res.rule = `z = ${job.studio.relief.height} · ${f.size.toPrecision(4)} · ${job.eff.progress.toFixed(2)} · h(u,v) (Phase 5 formula, CPU) · ${sc.surface.resolution}² · thickness ${(job.eff.thickness * f.size).toPrecision(3)}`;
      res.trace = 'many-to-one: height mixes all units within the kernel radius';
      break;
    }
    case 'crease': {
      const c = job.studio.crease;
      const creases = computeCreases({ count: inp.count, S: inp.S, C: inp.C, R: inp.R, D: inp.D, prev: inp.prev } as never, c.rule, c.density, c.angle);
      res.mesh = creaseMesh(creases, { size: c.scale, directionDeg: c.direction, progress: job.eff.progress, thickness: job.eff.thickness });
      res.rule = `${creases.length} creases (${c.rule}) · rigid fold · progress ${job.eff.progress.toFixed(2)} · thickness ${(job.eff.thickness * c.scale).toPrecision(3)}`;
      res.trace = c.rule === 'segment' ? 'one-to-one at panel level: panel k ← text segment k' : 'one-to-one at crease level: crease ← recurrence pair (prev(i), i)';
      res.warnings.push('procedural fold: self-intersection and paper feasibility are not checked');
      break;
    }
  }
  res.stats = analyzeMesh(res.mesh);
  const s = res.stats;
  if (s.volume !== null) {
    const bb = s.bbox;
    const bv = (bb.max[0] - bb.min[0]) * (bb.max[1] - bb.min[1]) * (bb.max[2] - bb.min[2]);
    res.occupancyRatio = bv > 0 ? s.volume / bv : null;
  }
  if (!res.thin && grid && (job.mode === 'isosurface' || job.mode === 'voxel')) {
    const g: VolumeGrid = grid;
    const o = occupancy(g, job.eff.threshold, job.mode === 'voxel' && sc.voxel.invert, false);
    const L = Math.max(...g.dims) * g.cell;
    res.thin = { ...thinMaterial(o.occ, o.dims, (sc.subtraction.minWall * L) / g.cell), cellSize: g.cell, minWall: sc.subtraction.minWall * L };
  }
  res.ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  return res;
}

/** 2D field shared with Phase 5 (density, tone, smoothing) for plate and relief. */
function studioField(job: BuildJob, resolution = job.studio.field.resolution): { tone: Float32Array; res: number; size: number } {
  const f = job.studio.field;
  const inp = job.input;
  const res = Math.max(16, Math.floor(resolution));
  const dom = f.bounds === 'auto' ? autoDomain(inp.pos, inp.mask, inp.count, f.plane, f.padding) : { cx: 0, cy: 0, half: f.fixedHalf };
  const raw = densityCPU(inp.pos, inp.mask, inp.count, f.plane, dom, { resolution: res, radius: f.radius, strength: f.strength });
  let max = 0;
  for (let k = 0; k < raw.length; k++) max = Math.max(max, raw[k]);
  const t = { scale: f.scale, normalization: f.normalization, reference: f.reference, exposure: f.exposure, contrast: f.contrast, threshold: f.threshold };
  const tone = new Float32Array(raw.length);
  for (let k = 0; k < raw.length; k++) tone[k] = toneValue(raw[k], max, t);
  return { tone: smoothCPU(tone, res, job.studio.relief.smoothing * res), res, size: 2 * dom.half };
}
