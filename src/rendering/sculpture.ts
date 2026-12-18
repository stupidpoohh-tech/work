import * as THREE from 'three';
import type { RenderMode } from '../state/config';

/**
 * Rendering engine.
 *
 * Holds GPU-side objects only. Coordinates come from the mapping /
 * transformation engines as a Float32Array and are uploaded into one shared
 * BufferAttribute; points, sequential line, recurrence line and highlight
 * all draw from that same attribute (no per-character objects).
 */
export class SculptureRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  private position: THREE.BufferAttribute = new THREE.BufferAttribute(new Float32Array(0), 3);
  private pointsGeo = new THREE.BufferGeometry();
  private seqGeo = new THREE.BufferGeometry();
  private recGeo = new THREE.BufferGeometry();
  private hlGeo = new THREE.BufferGeometry();
  private selGeo = new THREE.BufferGeometry();
  private pointMat = new THREE.PointsMaterial({ color: 0xffffff, size: 2, sizeAttenuation: false, transparent: true, opacity: 0.9, depthWrite: false });
  private seqMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25, depthWrite: false });
  private recMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25, depthWrite: false });
  private hlMat = new THREE.PointsMaterial({ color: 0xffffff, size: 5, sizeAttenuation: false, transparent: true, opacity: 1, depthTest: false });
  private selMat = new THREE.PointsMaterial({ color: 0xffffff, size: 11, sizeAttenuation: false, transparent: true, opacity: 1, depthTest: false });
  readonly points: THREE.Points;
  readonly sequential: THREE.Line;
  readonly recurrence: THREE.LineSegments;
  readonly highlight: THREE.Points;
  readonly selected: THREE.Points;
  private count = 0;
  private axes: THREE.LineSegments;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x000000, 1);
    this.points = new THREE.Points(this.pointsGeo, this.pointMat);
    this.sequential = new THREE.Line(this.seqGeo, this.seqMat);
    this.recurrence = new THREE.LineSegments(this.recGeo, this.recMat);
    this.highlight = new THREE.Points(this.hlGeo, this.hlMat);
    this.selected = new THREE.Points(this.selGeo, this.selMat);
    this.highlight.renderOrder = 2;
    this.selected.renderOrder = 3;
    for (const o of [this.points, this.sequential, this.recurrence, this.highlight, this.selected]) {
      o.frustumCulled = false;
      this.scene.add(o);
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
    for (const g of [this.pointsGeo, this.seqGeo, this.recGeo, this.hlGeo, this.selGeo]) {
      g.setAttribute('position', this.position);
    }
    this.pointsGeo.setDrawRange(0, count);
    this.seqGeo.setDrawRange(0, count);

    // Recurrence: segment (prev[i], i) for every repeated unit.
    let segs = 0;
    for (let i = 0; i < count; i++) if (prev[i] >= 0) segs++;
    const idx = new Uint32Array(segs * 2);
    let k = 0;
    for (let i = 0; i < count; i++) {
      if (prev[i] >= 0) {
        idx[k++] = prev[i];
        idx[k++] = i;
      }
    }
    this.recGeo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.recGeo.setDrawRange(0, idx.length);
    this.setHighlight([], -1);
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

  resize(w: number, h: number): void {
    this.renderer.setSize(w, h, false);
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
