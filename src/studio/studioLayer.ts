import * as THREE from 'three';
import type { EncodedText } from '../encoding/types';
import type { ExperimentConfig, FieldSource, StudioConfig } from '../state/config';
import { FieldEngine } from '../shader/fieldEngine';
import type { GpuCapabilities } from '../shader/capabilities';
import { autoDomain } from '../shader/fieldMath';
import type { FieldDomain, ToneParams } from '../shader/fieldMath';
import { aggregationFor, fullWindow } from '../shader/recurrenceMath';
import type { MatrixWindow, RecurrenceParams } from '../shader/recurrenceMath';
import { createFieldMaterial, createRecurrenceMaterial } from '../shader/materials';
import { computeCreases, MAX_CREASES } from '../surface/crease';
import type { Crease } from '../surface/crease';
import { MATERIAL_PRESETS, SURFACE_UNIFORMS, applySurfaceShader, createSurfaceMesh, setSurfaceGeometry } from '../surface/surfaceMaterial';
import { boundsOf } from '../rendering';

const REL_ID = { full: 0, previous: 1, interval: 2, ngram: 3 } as const;
/** World size of the recurrence matrix plane (i, j ∈ window → [−50, 50]). */
export const MATRIX_SIZE = 100;

/** Geometry handed over by the Phase 1–4 pipeline (common input of every studio mode). */
export interface StudioInput {
  enc: EncodedText;
  pos: Float32Array;
  mask: Uint8Array | null;
}

/** Normalization basis imposed by another view (comparison with shared basis). */
export interface FieldOverride {
  domain: FieldDomain | null;
  /** Raw-field reference: the other view's field maximum. */
  reference: number | null;
}

type Active = 'none' | 'density' | 'recurrence' | 'contour' | 'relief' | 'crease' | 'perforation';

/**
 * Phase 5 layer of one view. Owns the field engine, display planes, the
 * deformable sheet, lights and shadow receivers, all inside the view's scene.
 *
 * The geometry (positions + mask) is never modified here: every mode reads
 * the Phase 1–4 output and derives an image, field or surface from it.
 */
export class StudioLayer {
  readonly group = new THREE.Group();
  readonly field: FieldEngine;
  private readonly scene: THREE.Scene;
  private readonly root: THREE.Object3D;
  private fieldMesh: THREE.Mesh;
  private fieldMat = createFieldMaterial();
  private recMesh: THREE.Mesh;
  private recMat = createRecurrenceMaterial();
  readonly surfUniforms = SURFACE_UNIFORMS();
  private surface: THREE.Mesh;
  private surfaceBack: THREE.Mesh;
  private cubes: THREE.InstancedMesh | null = null;
  private cubeMat = new THREE.MeshStandardMaterial({ color: 0xd8d8d8, roughness: 0.9, metalness: 0 });
  private receivers: { floor: THREE.Group; back: THREE.Group; side: THREE.Group };
  private receiverMats: THREE.ShadowMaterial[] = [];
  private ambient = new THREE.AmbientLight(0xffffff, 0.35);
  private sun = new THREE.DirectionalLight(0xffffff, 2.4);
  private lamp = new THREE.PointLight(0xffffff, 3, 0, 0);
  private sphere = new THREE.Sphere(new THREE.Vector3(), 1);
  active: Active = 'none';
  /** Last field domain (density) — shared with a comparison view. */
  domain: FieldDomain = { cx: 0, cy: 0, half: 1 };
  creases: Crease[] = [];
  fieldSize = MATRIX_SIZE;
  info = '';
  fieldSource: FieldSource | null = null;
  private window: MatrixWindow = { i0: 0, j0: 0, span: 1 };

  constructor(renderer: THREE.WebGLRenderer, caps: GpuCapabilities, scene: THREE.Scene, root: THREE.Object3D) {
    this.scene = scene;
    this.root = root;
    this.field = new FieldEngine(renderer, caps);
    const quad = new THREE.PlaneGeometry(1, 1);
    this.fieldMesh = new THREE.Mesh(quad, this.fieldMat);
    this.fieldMesh.renderOrder = -1;
    this.fieldMat.depthWrite = false;
    this.recMesh = new THREE.Mesh(quad, this.recMat);
    this.surface = createSurfaceMesh(this.surfUniforms, 1);
    const backMat = applySurfaceShader(new THREE.MeshStandardMaterial({ color: 0x7a7a7a, roughness: 1, metalness: 0, side: THREE.DoubleSide }), this.surfUniforms, true);
    this.surfaceBack = new THREE.Mesh(this.surface.geometry, backMat);
    this.surfaceBack.customDepthMaterial = this.surface.customDepthMaterial;
    this.surfaceBack.customDistanceMaterial = this.surface.customDistanceMaterial;
    this.surfaceBack.frustumCulled = false;
    this.surfaceBack.castShadow = true;
    const mkReceiver = (): THREE.Group => {
      const g = new THREE.Group();
      const base = new THREE.Mesh(quad, new THREE.MeshBasicMaterial({ color: 0xdcdcdc, side: THREE.DoubleSide }));
      const shade = new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.85, side: THREE.DoubleSide });
      shade.polygonOffset = true;
      shade.polygonOffsetFactor = -1;
      shade.polygonOffsetUnits = -1;
      this.receiverMats.push(shade);
      const over = new THREE.Mesh(quad, shade);
      over.receiveShadow = true;
      g.add(base, over);
      return g;
    };
    this.receivers = { floor: mkReceiver(), back: mkReceiver(), side: mkReceiver() };
    this.receivers.floor.rotation.x = -Math.PI / 2;
    this.receivers.side.rotation.y = Math.PI / 2;
    this.sun.castShadow = true;
    this.lamp.castShadow = true;
    this.group.add(this.fieldMesh, this.recMesh, this.surface, this.surfaceBack, this.ambient, this.sun, this.sun.target, this.lamp);
    for (const r of Object.values(this.receivers)) this.group.add(r);
    scene.add(this.group);
    this.hideAll();
  }

  private hideAll(): void {
    for (const o of this.group.children) o.visible = false;
    if (this.cubes) this.cubes.visible = false;
  }

  /** Which Phase 5 object the configuration asks for. */
  static activeOf(s: StudioConfig): Active {
    switch (s.mode) {
      case 'geometry':
      case 'sculpture':
        return 'none';
      case 'shader':
        return s.shader;
      case 'surface':
        return s.surface;
      case 'projection':
        return s.shadow.target === 'geometry' ? 'none' : s.shadow.target;
    }
  }

  /** Field source required by the current mode, or null. */
  static sourceOf(s: StudioConfig): FieldSource | null {
    const a = StudioLayer.activeOf(s);
    if (a === 'density') return 'density';
    if (a === 'contour') return s.contour.source;
    if (a === 'relief' || a === 'perforation') return s.surfaceSource;
    return null;
  }

  private toneParams(s: StudioConfig, override: FieldOverride | null): ToneParams {
    const f = s.field;
    const ref = override?.reference;
    return {
      scale: f.scale,
      normalization: ref != null ? 'fixed' : f.normalization,
      reference: ref != null ? Math.max(1e-9, ref) : f.reference,
      exposure: f.exposure,
      contrast: f.contrast,
      threshold: f.threshold,
    };
  }

  private recParams(s: StudioConfig): RecurrenceParams {
    const r = s.recurrence;
    return { relation: r.relation, intervalMin: r.intervalMin, intervalMax: r.intervalMax, ngram: r.ngram };
  }

  private matrixWindow(s: StudioConfig, n: number): MatrixWindow {
    const r = s.recurrence;
    if (!(r.span > 0)) return fullWindow(n);
    return { i0: Math.max(0, Math.floor(r.i0)), j0: Math.max(0, Math.floor(r.j0)), span: Math.max(1, Math.floor(r.span)) };
  }

  /** Recompute the field (if any) and update every object for the current configuration. */
  update(cfg: ExperimentConfig, input: StudioInput, override: FieldOverride | null = null): void {
    const s = cfg.studio;
    const active = StudioLayer.activeOf(s);
    this.active = active;
    this.hideAll();
    this.root.position.set(0, 0, 0);
    this.root.rotation.set(0, 0, 0);
    this.root.visible = true;
    this.fieldSource = StudioLayer.sourceOf(s);
    const { enc, pos, mask } = input;
    this.window = this.matrixWindow(s, enc.count);
    const smoothing = s.mode === 'surface' || s.mode === 'projection' ? s.relief.smoothing : 0;
    const parts: string[] = [];

    // ── field ──
    if (this.fieldSource === 'density') {
      const f = s.field;
      this.domain = override?.domain ?? (f.bounds === 'auto' ? autoDomain(pos, mask, enc.count, f.plane, f.padding) : { cx: 0, cy: 0, half: f.fixedHalf });
      this.field.density(pos, mask, enc.count, f.plane, this.domain, { resolution: f.resolution, radius: f.radius, strength: f.strength });
      this.field.tone(this.toneParams(s, override), smoothing);
      this.fieldSize = 2 * this.domain.half;
      parts.push(`density ${this.field.res}² · plane ${f.plane} · domain ±${this.domain.half.toPrecision(4)} · kernel h ${(f.radius * this.field.res).toFixed(1)}px`);
    } else if (this.fieldSource === 'recurrence') {
      this.field.recurrence(enc, this.window, this.recParams(s), s.field.resolution);
      this.field.tone(this.toneParams(s, override), smoothing);
      this.fieldSize = MATRIX_SIZE;
      parts.push(`recurrence ${this.field.res}² · ${aggregationFor(this.window.span, this.field.res).description}`);
    }
    if (this.fieldSource) {
      const norm = override?.reference != null ? `shared ref ${override.reference.toPrecision(4)}` : s.field.normalization === 'fixed' ? `fixed ref ${s.field.reference}` : 'auto (own max)';
      parts.push(`${this.field.path.toUpperCase()}${this.field.pathReason ? ` (${this.field.pathReason})` : ''} · ${s.field.scale} · ${norm}`);
    }

    // ── display ──
    const fm = this.fieldMat.uniforms;
    switch (active) {
      case 'none':
        break;
      case 'density':
      case 'contour': {
        fm.tField.value = this.field.toneTexture;
        fm.uInvert.value = s.field.invert ? 1 : 0;
        fm.uMode.value = active === 'contour' ? 1 : 0;
        const c = s.contour;
        const t = Math.min(0.999, Math.max(0, c.threshold));
        const delta = c.spacing === 'count' ? (1 - t) / (Math.max(1, c.count) + 1) : Math.max(1e-4, c.interval);
        fm.uThreshold.value = t;
        fm.uDelta.value = delta;
        fm.uMaxLevel.value = c.spacing === 'count' ? Math.max(1, Math.floor(c.count)) : Math.max(0, Math.ceil((1 - t) / delta) - 1);
        fm.uWidth.value = c.width;
        fm.uStyle.value = c.style === 'continuous' ? 0 : 1;
        this.fieldMesh.visible = true;
        this.fieldMesh.scale.set(this.fieldSize, this.fieldSize, 1);
        if (active === 'contour') parts.push(`contour Δ ${delta.toFixed(4)} · levels ${fm.uMaxLevel.value}`);
        this.alignRoot(s, this.fieldSource === 'density' && s.field.overlayPoints);
        break;
      }
      case 'recurrence': {
        const data = this.field.recurrenceData(enc);
        const u = this.recMat.uniforms;
        u.tData.value = data.tex;
        u.uDataWidth.value = data.width;
        u.uCount.value = enc.count;
        u.uRelation.value = REL_ID[s.recurrence.relation];
        (u.uInterval.value as THREE.Vector2).set(s.recurrence.intervalMin, s.recurrence.intervalMax);
        u.uNgram.value = Math.max(1, Math.min(8, Math.floor(s.recurrence.ngram)));
        (u.uWindow.value as THREE.Vector3).set(this.window.i0, this.window.j0, this.window.span);
        u.uInvert.value = s.field.invert ? 1 : 0;
        this.recMesh.visible = true;
        this.recMesh.scale.set(MATRIX_SIZE, MATRIX_SIZE, 1);
        this.fieldSize = MATRIX_SIZE;
        this.root.visible = false;
        parts.push(`window i ${this.window.i0}…${this.window.i0 + this.window.span - 1} · j ${this.window.j0}…${this.window.j0 + this.window.span - 1} of ${enc.count}`);
        break;
      }
      case 'relief':
      case 'crease':
      case 'perforation':
        this.showSurface(s, enc, active, parts);
        break;
    }
    this.updateLights(s, input, parts);
    this.info = parts.join('\n');
  }

  /** Surface transformation progress (uniform only; the field is not recomputed). */
  setProgress(p: number): void {
    this.surfUniforms.uProgress.value = Math.min(1, Math.max(0, p));
  }

  /** Place the points so that the field plane's axes coincide with screen X/Y (overlay). */
  private alignRoot(s: StudioConfig, visible: boolean): void {
    this.root.visible = visible;
    const p = s.field.plane;
    if (p === 'XZ') this.root.rotation.set(-Math.PI / 2, 0, 0);
    else if (p === 'ZY') this.root.rotation.set(0, Math.PI / 2, 0);
    this.root.position.set(-this.domain.cx, -this.domain.cy, 0);
  }

  private showSurface(s: StudioConfig, enc: EncodedText, kind: 'relief' | 'crease' | 'perforation', parts: string[]): void {
    const u = this.surfUniforms;
    this.root.visible = false;
    const size = kind === 'crease' ? Math.max(1, s.crease.scale) : this.fieldSize;
    const segs = kind === 'relief' ? s.relief.resolution : kind === 'crease' ? s.crease.resolution : 1;
    setSurfaceGeometry(this.surface, size, Math.max(1, Math.min(1024, Math.floor(segs))));
    this.surfaceBack.geometry = this.surface.geometry;
    u.uSurfMode.value = kind === 'relief' ? 0 : kind === 'crease' ? 1 : 2;
    u.uSize.value = size;
    u.uProgress.value = Math.min(1, Math.max(0, s.progress));
    u.tField.value = this.field.smoothTexture;
    u.uTexel.value = 1 / Math.max(1, this.field.res);
    if (kind === 'relief') {
      u.uHeight.value = s.relief.height * size;
      u.uInvert.value = s.relief.invert ? 1 : 0;
      parts.push(`relief z = ${(s.relief.height * size).toPrecision(3)} · ${(u.uProgress.value * 100).toFixed(0)}% · h(u,v) · mesh ${segs}² · σ ${(s.relief.smoothing * this.field.res).toFixed(1)}px`);
    } else if (kind === 'crease') {
      this.creases = computeCreases(enc, s.crease.rule, s.crease.density, s.crease.angle);
      const pa = u.uCreasePos.value;
      const aa = u.uCreaseAng.value;
      pa.fill(0);
      aa.fill(0);
      this.creases.forEach((c, k) => {
        if (k >= MAX_CREASES) return;
        pa[k] = c.position;
        aa[k] = c.angle;
      });
      u.uCreaseCount.value = Math.min(MAX_CREASES, this.creases.length);
      u.uFoldDir.value = THREE.MathUtils.degToRad(s.crease.direction);
      parts.push(`crease ${this.creases.length} folds (${s.crease.rule}) · max |θ| ${Math.max(0, ...this.creases.map((c) => Math.abs(c.angle))).toFixed(1)}° · ${(u.uProgress.value * 100).toFixed(0)}%`);
    } else {
      const p = s.perforation;
      u.uPerfStyle.value = p.style === 'region' ? 0 : 1;
      u.uPerfThreshold.value = p.threshold;
      u.uHoleScale.value = p.holeScale;
      u.uInvert.value = p.invert ? 1 : 0;
      u.uEdge.value = p.edge;
      parts.push(`perforation (${p.style}) — fragment mask, not a mesh (cut geometry: Phase 6)`);
    }
    const mat = this.surface.material as THREE.MeshStandardMaterial;
    const preset = MATERIAL_PRESETS[s.relief.material];
    mat.roughness = preset.roughness;
    mat.metalness = preset.metalness;
    const shadowOnly = s.mode === 'projection' && s.shadow.shadowOnly;
    for (const m of [mat, this.surfaceBack.material as THREE.Material]) {
      m.colorWrite = !shadowOnly;
      m.depthWrite = !shadowOnly;
    }
    this.surface.visible = true;
    const thick = kind === 'perforation' ? s.perforation.thickness : 0;
    this.surfaceBack.visible = thick > 0;
    this.surfaceBack.position.z = -thick * size;
    this.surface.rotation.set(0, 0, 0);
    this.surfaceBack.rotation.set(0, 0, 0);
    const lift = kind === 'relief' ? s.relief.height * size * 0.5 : kind === 'crease' ? size * 0.25 : thick * size;
    this.sphere.center.set(0, 0, lift * 0.5);
    this.sphere.radius = Math.hypot(size / Math.SQRT2, lift);
  }

  private showGeometryTarget(input: StudioInput): void {
    const { pos, mask, enc } = input;
    const vis: number[] = [];
    for (let i = 0; i < enc.count; i++) if (!mask || mask[i]) vis.push(i);
    const b = boundsOf(pos);
    this.sphere.copy(b);
    if (!this.cubes || this.cubes.instanceMatrix.count < vis.length) {
      this.cubes?.removeFromParent();
      this.cubes?.dispose();
      this.cubes?.geometry.dispose();
      const cap = Math.max(64, vis.length);
      this.cubes = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), this.cubeMat, cap);
      this.cubes.castShadow = true;
      this.cubes.frustumCulled = false;
      this.group.add(this.cubes);
    }
    this.cubes.count = vis.length;
    this.cubes.visible = true;
    this.root.visible = false;
    this.cubeSize = Math.max(1e-6, b.radius * 0.01);
    const m = new THREE.Matrix4();
    const k = this.cubeScale * this.cubeSize;
    vis.forEach((i, n) => {
      m.makeScale(k, k, k).setPosition(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]);
      this.cubes!.setMatrixAt(n, m);
    });
    this.cubes.instanceMatrix.needsUpdate = true;
  }
  private cubeSize = 1;
  private cubeScale = 2;

  private updateLights(s: StudioConfig, input: StudioInput, parts: string[]): void {
    if (s.mode === 'geometry' || s.mode === 'shader' || s.mode === 'sculpture') {
      // the Phase 6 layer brings its own lights
      if (s.mode === 'sculpture') this.ambient.visible = this.sun.visible = this.lamp.visible = false;
      return;
    }
    this.ambient.visible = true;
    if (s.mode === 'projection' && s.shadow.target === 'geometry') {
      this.cubeScale = s.shadow.cube;
      this.showGeometryTarget(input);
    }
    const c = this.sphere.center;
    const r = Math.max(1e-6, this.sphere.radius);
    if (s.mode === 'surface') {
      // light angles in the sheet frame: azimuth around the normal (+z), elevation above the sheet
      const az = THREE.MathUtils.degToRad(s.relief.lightAzimuth);
      const el = THREE.MathUtils.degToRad(s.relief.lightElevation);
      const d = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el));
      this.placeSun(c, d, 3 * r, r * 1.6, s.shadow.mapSize);
      this.sun.visible = true;
      return;
    }
    // projection: world frame, y up; azimuth from +z toward +x
    const sh = s.shadow;
    const shadowOnly = sh.shadowOnly;
    this.cubeMat.colorWrite = !shadowOnly;
    this.cubeMat.depthWrite = !shadowOnly;
    const az = THREE.MathUtils.degToRad(sh.azimuth);
    const el = THREE.MathUtils.degToRad(sh.elevation);
    const d = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    const dist = Math.max(1.05, sh.distance) * r;
    const span = 6 * r;
    const off = 1.05 * r;
    this.receivers.floor.position.set(c.x, c.y - off, c.z);
    this.receivers.back.position.set(c.x, c.y, c.z - off);
    this.receivers.side.position.set(c.x - off, c.y, c.z);
    for (const g of Object.values(this.receivers)) g.scale.set(span, span, 1);
    this.receivers.floor.visible = sh.plane === 'floor' || sh.plane === 'all';
    this.receivers.back.visible = sh.plane === 'back' || sh.plane === 'all';
    this.receivers.side.visible = sh.plane === 'side' || sh.plane === 'all';
    for (const m of this.receiverMats) m.opacity = sh.contrast;
    parts.push(`${sh.light} light az ${sh.azimuth}° el ${sh.elevation}° dist ${sh.distance}·r · receiver ${sh.plane} · map ${Math.max(256, Math.min(4096, sh.mapSize))}²${sh.target === 'geometry' ? ` · ${this.cubes?.count ?? 0} cubes` : ''}${sh.shadowOnly ? ' · shadow only' : ''}`);
    if (sh.light === 'directional') {
      this.placeSun(c, d, dist, span / 2, sh.mapSize);
      this.sun.visible = true;
    } else {
      this.lamp.position.copy(c).addScaledVector(d, dist);
      this.lamp.shadow.camera.near = Math.max(1e-3, dist * 0.05);
      this.lamp.shadow.camera.far = dist + 4 * r;
      this.lamp.shadow.camera.updateProjectionMatrix();
      this.setMapSize(this.lamp, sh.mapSize);
      this.lamp.visible = true;
    }
  }

  private placeSun(c: THREE.Vector3, d: THREE.Vector3, dist: number, half: number, mapSize: number): void {
    this.sun.position.copy(c).addScaledVector(d, dist);
    this.sun.target.position.copy(c);
    this.sun.target.updateMatrixWorld();
    const cam = this.sun.shadow.camera;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.near = Math.max(1e-3, dist - 4 * half);
    cam.far = dist + 4 * half;
    cam.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = half * 0.002;
    this.setMapSize(this.sun, mapSize);
  }

  private setMapSize(light: THREE.DirectionalLight | THREE.PointLight, size: number): void {
    const s = Math.max(256, Math.min(4096, Math.floor(size)));
    if (light.shadow.mapSize.x === s) return;
    light.shadow.mapSize.set(s, s);
    light.shadow.map?.dispose();
    light.shadow.map = null;
  }

  /** Bounds to frame with the camera (the Phase 5 object, receivers included in projection). */
  bounds(s: StudioConfig): THREE.Sphere {
    if (s.mode === 'shader') return new THREE.Sphere(new THREE.Vector3(), (this.fieldSize / 2) * Math.SQRT2 * 0.75);
    if (s.mode === 'projection') return new THREE.Sphere(this.sphere.center.clone(), this.sphere.radius * 2.2);
    return this.sphere.clone();
  }

  /** On-screen aggregation of the recurrence display (camera-dependent). */
  displayAggregation(camera: THREE.Camera, width: number, height: number): string {
    if (this.active !== 'recurrence') return '';
    const a = new THREE.Vector3(-MATRIX_SIZE / 2, -MATRIX_SIZE / 2, 0).project(camera);
    const b = new THREE.Vector3(MATRIX_SIZE / 2, MATRIX_SIZE / 2, 0).project(camera);
    const px = Math.max(1, Math.max(Math.abs(a.x - b.x) * width, Math.abs(a.y - b.y) * height) / 2);
    return `screen ${Math.round(px)}px · ${aggregationFor(this.window.span, px).description}`;
  }

  dispose(): void {
    this.field.dispose();
    this.fieldMat.dispose();
    this.recMat.dispose();
    (this.fieldMesh.geometry as THREE.BufferGeometry).dispose();
    this.surface.geometry.dispose();
    for (const m of [this.surface.material, this.surfaceBack.material, this.surface.customDepthMaterial, this.surface.customDistanceMaterial]) (m as THREE.Material | undefined)?.dispose();
    this.cubes?.geometry.dispose();
    this.cubes?.dispose();
    this.cubeMat.dispose();
    for (const m of this.receiverMats) m.dispose();
    this.sun.shadow.map?.dispose();
    this.lamp.shadow.map?.dispose();
    this.scene.remove(this.group);
  }
}
