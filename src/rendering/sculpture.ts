import * as THREE from 'three';
import type { RenderMode } from '../state/config';

/**
 * Rendering engine.
 *
 * Holds GPU-side objects only. Coordinates come from the mapping /
 * transformation engines as a Float32Array and are uploaded into one shared
 * BufferAttribute; points, sequential line, recurrence line and highlight
 * all draw from that same attribute (no per-character objects).
 *
 * Every mark is drawn through an index buffer, so units excluded by a
 * projection (mask = 0) are removed from points and lines without changing
 * any other unit's index. A shared colour attribute carries per-unit colour.
 */
export class SculptureRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  private position: THREE.BufferAttribute = new THREE.BufferAttribute(new Float32Array(0), 3);
  private color: THREE.BufferAttribute = new THREE.BufferAttribute(new Float32Array(0), 3);
  /** Full index lists and their masked working copies. */
  private full = { points: new Uint32Array(0), seq: new Uint32Array(0), rec: new Uint32Array(0) };
  private idx = {
    points: new THREE.BufferAttribute(new Uint32Array(0), 1),
    seq: new THREE.BufferAttribute(new Uint32Array(0), 1),
    rec: new THREE.BufferAttribute(new Uint32Array(0), 1),
  };
  private masked = false;
  private pointsGeo = new THREE.BufferGeometry();
  private seqGeo = new THREE.BufferGeometry();
  private recGeo = new THREE.BufferGeometry();
  private hlGeo = new THREE.BufferGeometry();
  private selGeo = new THREE.BufferGeometry();
  private pointMat = new THREE.PointsMaterial({ color: 0xffffff, vertexColors: true, size: 2, sizeAttenuation: false, transparent: true, opacity: 0.9, depthWrite: false });
  private seqMat = new THREE.LineBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, opacity: 0.25, depthWrite: false });
  private recMat = new THREE.LineBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, opacity: 0.25, depthWrite: false });
  private hlMat = new THREE.PointsMaterial({ color: 0xffffff, size: 5, sizeAttenuation: false, transparent: true, opacity: 1, depthTest: false });
  private selMat = new THREE.PointsMaterial({ color: 0xffffff, size: 11, sizeAttenuation: false, transparent: true, opacity: 1, depthTest: false });
  readonly points: THREE.Points;
  readonly sequential: THREE.LineSegments;
  readonly recurrence: THREE.LineSegments;
  readonly highlight: THREE.Points;
  readonly selected: THREE.Points;
  private count = 0;
  private axes: THREE.LineSegments;

  /** Group holding the sculpture marks (transformable as a whole for field alignment). */
  readonly root = new THREE.Group();

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    this.scene.add(this.root);
    this.points = new THREE.Points(this.pointsGeo, this.pointMat);
    this.sequential = new THREE.LineSegments(this.seqGeo, this.seqMat);
    this.recurrence = new THREE.LineSegments(this.recGeo, this.recMat);
    this.highlight = new THREE.Points(this.hlGeo, this.hlMat);
    this.selected = new THREE.Points(this.selGeo, this.selMat);
    this.highlight.renderOrder = 2;
    this.selected.renderOrder = 3;
    for (const o of [this.points, this.sequential, this.recurrence, this.highlight, this.selected]) {
      o.frustumCulled = false;
      this.root.add(o);
    }
    this.selMat.color.set(0xffffff);
    this.hlMat.color.set(0xbfbfbf);
    this.axes = makeAxes();
    this.axes.visible = false;
    this.scene.add(this.axes);
  }

  /** Allocate buffers for a new unit count and recurrence relation. */
  setTopology(count: number, prev: Int32Array): void {
    this.count = count;
    this.position = new THREE.BufferAttribute(new Float32Array(Math.max(count, 1) * 3), 3);
    this.position.setUsage(THREE.DynamicDrawUsage);
    this.color = new THREE.BufferAttribute(new Float32Array(Math.max(count, 1) * 3).fill(1), 3);
    this.color.setUsage(THREE.DynamicDrawUsage);
    for (const g of [this.pointsGeo, this.seqGeo, this.recGeo, this.hlGeo, this.selGeo]) {
      g.setAttribute('position', this.position);
    }
    for (const g of [this.pointsGeo, this.seqGeo, this.recGeo]) g.setAttribute('color', this.color);

    // Points: every unit. Sequential: segment (i, i+1). Recurrence: segment (prev[i], i).
    const pts = new Uint32Array(count);
    for (let i = 0; i < count; i++) pts[i] = i;
    const seq = new Uint32Array(Math.max(0, count - 1) * 2);
    for (let i = 0; i + 1 < count; i++) {
      seq[2 * i] = i;
      seq[2 * i + 1] = i + 1;
    }
    let segs = 0;
    for (let i = 0; i < count; i++) if (prev[i] >= 0) segs++;
    const rec = new Uint32Array(segs * 2);
    let k = 0;
    for (let i = 0; i < count; i++) {
      if (prev[i] >= 0) {
        rec[k++] = prev[i];
        rec[k++] = i;
      }
    }
    this.full = { points: pts, seq, rec };
    this.idx = {
      points: new THREE.BufferAttribute(pts.slice(), 1),
      seq: new THREE.BufferAttribute(seq.slice(), 1),
      rec: new THREE.BufferAttribute(rec.slice(), 1),
    };
    for (const a of Object.values(this.idx)) a.setUsage(THREE.DynamicDrawUsage);
    this.pointsGeo.setIndex(this.idx.points);
    this.seqGeo.setIndex(this.idx.seq);
    this.recGeo.setIndex(this.idx.rec);
    this.pointsGeo.setDrawRange(0, pts.length);
    this.seqGeo.setDrawRange(0, seq.length);
    this.recGeo.setDrawRange(0, rec.length);
    this.masked = false;
    this.setHighlight([], -1);
  }

  /**
   * Exclude units with mask[i] = 0 from every mark (a line is drawn only if
   * both ends are visible). null restores all units. Reuses existing buffers.
   */
  setMask(mask: Uint8Array | null): void {
    if (mask === null) {
      if (!this.masked) return;
      this.masked = false;
      this.copyIndex('points', this.full.points, this.pointsGeo);
      this.copyIndex('seq', this.full.seq, this.seqGeo);
      this.copyIndex('rec', this.full.rec, this.recGeo);
      return;
    }
    this.masked = true;
    const filterPairs = (src: Uint32Array, dst: Uint32Array): number => {
      let n = 0;
      for (let j = 0; j < src.length; j += 2) {
        const a = src[j], b = src[j + 1];
        if (mask[a] && mask[b]) {
          dst[n++] = a;
          dst[n++] = b;
        }
      }
      return n;
    };
    const pd = this.idx.points.array as Uint32Array;
    let n = 0;
    for (let i = 0; i < this.count; i++) if (mask[i]) pd[n++] = i;
    this.finishIndex('points', n, this.pointsGeo);
    this.finishIndex('seq', filterPairs(this.full.seq, this.idx.seq.array as Uint32Array), this.seqGeo);
    this.finishIndex('rec', filterPairs(this.full.rec, this.idx.rec.array as Uint32Array), this.recGeo);
  }

  private copyIndex(key: 'points' | 'seq' | 'rec', src: Uint32Array, geo: THREE.BufferGeometry): void {
    (this.idx[key].array as Uint32Array).set(src);
    this.finishIndex(key, src.length, geo);
  }

  private finishIndex(key: 'points' | 'seq' | 'rec', n: number, geo: THREE.BufferGeometry): void {
    const a = this.idx[key];
    a.clearUpdateRanges();
    a.addUpdateRange(0, Math.max(1, n));
    a.needsUpdate = true;
    geo.setDrawRange(0, n);
  }

  /** Per-unit RGB colours (length 3·count). */
  setColors(rgb: Float32Array): void {
    (this.color.array as Float32Array).set(rgb.subarray(0, this.count * 3));
    this.color.needsUpdate = true;
  }

  setPositions(pos: Float32Array): void {
    (this.position.array as Float32Array).set(pos.subarray(0, this.count * 3));
    this.position.needsUpdate = true;
  }

  /** Highlight all occurrences of one identity, plus a single selected unit. */
  setHighlight(indices: number[], selected: number): void {
    this.hlGeo.setIndex(new THREE.BufferAttribute(new Uint32Array(indices), 1));
    this.hlGeo.setDrawRange(0, indices.length);
    const sel = selected >= 0 && selected < this.count ? [selected] : [];
    this.selGeo.setIndex(new THREE.BufferAttribute(new Uint32Array(sel), 1));
    this.selGeo.setDrawRange(0, sel.length);
  }

  setMode(mode: RenderMode): void {
    this.points.visible = mode === 'points' || mode === 'combined';
    this.sequential.visible = mode === 'sequential' || mode === 'combined';
    this.recurrence.visible = mode === 'recurrence' || mode === 'combined';
  }

  setStyle(pointSize: number, pointOpacity: number, lineOpacity: number): void {
    this.pointMat.size = pointSize;
    this.pointMat.opacity = pointOpacity;
    this.seqMat.opacity = lineOpacity;
    this.recMat.opacity = lineOpacity;
    this.hlMat.size = Math.max(4, pointSize * 2.5);
    this.selMat.size = Math.max(9, pointSize * 5);
  }

  setAxesVisible(v: boolean, size: number): void {
    this.axes.visible = v;
    this.axes.scale.setScalar(size);
  }

  render(camera: THREE.Camera): void {
    this.renderer.render(this.scene, camera);
  }
}

/** Reference axes (observation aid, not part of the sculpture). */
function makeAxes(): THREE.LineSegments {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, -1, 0, 0, 1], 3));
  const m = new THREE.LineBasicMaterial({ color: 0x555555, transparent: true, opacity: 0.6 });
  const l = new THREE.LineSegments(g, m);
  l.frustumCulled = false;
  return l;
}

/** Bounding sphere of one or more coordinate arrays (deterministic). */
export function boundsOf(...arrays: Float32Array[]): THREE.Sphere {
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  let any = false;
  for (const a of arrays) {
    for (let j = 0; j + 2 < a.length; j += 3) {
      v.set(a[j], a[j + 1], a[j + 2]);
      box.expandByPoint(v);
      any = true;
    }
  }
  const s = new THREE.Sphere();
  if (!any) return new THREE.Sphere(new THREE.Vector3(), 1);
  box.getBoundingSphere(s);
  if (s.radius < 1e-6) s.radius = 1;
  return s;
}

/** Shared WebGL renderer for every view of the lab. */
export function createWebGLRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  r.setClearColor(0x000000, 1);
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFShadowMap;
  return r;
}
