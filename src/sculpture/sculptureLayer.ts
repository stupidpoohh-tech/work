import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { ExperimentConfig, SculptMaterial } from '../state/config';
import type { BuildResult } from './job';
import type { Effective } from './timeline';
import { componentCentroids } from './meshOps';
import { sectionPlane, sliceMesh } from './section';
import type { SectionPlane, SectionResult } from './section';
import { voxelList } from './voxels';

export interface PlacedSection {
  plane: SectionPlane;
  result: SectionResult;
  /** Offset along the normal, as a fraction of the half extent (−1 … 1). */
  at: number;
}

/**
 * Phase 6 display of one view: the generated mesh (exactly the exported
 * geometry), voxel instances, the field cloud of the materialization
 * timeline, clipping, geometric sections, problem edges, lights, shadow
 * receivers and material presets. Owns every GPU resource it creates.
 */
export class SculptureLayer {
  readonly group = new THREE.Group();
  result: BuildResult | null = null;
  sections: PlacedSection[] = [];
  private readonly scene: THREE.Scene;
  private readonly root: THREE.Object3D;
  private readonly renderer: THREE.WebGLRenderer;
  private geometry = new THREE.BufferGeometry();
  private exploded: THREE.BufferGeometry | null = null;
  private mesh: THREE.Mesh;
  private voxels: THREE.InstancedMesh | null = null;
  private voxelKey = '';
  private cloud: THREE.Points | null = null;
  private cloudMat = new THREE.PointsMaterial({ size: 2, sizeAttenuation: false, vertexColors: true, transparent: true, depthWrite: false });
  private sectionLines: THREE.LineSegments;
  private problemLines: THREE.LineSegments;
  private materials: Record<SculptMaterial, THREE.Material>;
  private sun = new THREE.DirectionalLight(0xffffff, 2.4);
  private hemi = new THREE.HemisphereLight(0xffffff, 0x303030, 0.55);
  private floor: THREE.Group;
  private back: THREE.Group;
  private shadowMats: THREE.ShadowMaterial[] = [];
  private env: THREE.Texture | null = null;
  private clip: THREE.Plane[] = [];
  private sphere = new THREE.Sphere(new THREE.Vector3(), 1);
  info = '';

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, root: THREE.Object3D) {
    this.renderer = renderer;
    this.scene = scene;
    this.root = root;
    renderer.localClippingEnabled = true;
    this.materials = {
      matte: new THREE.MeshStandardMaterial({ color: 0xf0f0f0, roughness: 1, metalness: 0 }),
      black: new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.8, metalness: 0 }),
      ceramic: new THREE.MeshPhysicalMaterial({ color: 0xf3f1ec, roughness: 0.32, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.12 }),
      metal: new THREE.MeshStandardMaterial({ color: 0xcfcfcf, roughness: 0.38, metalness: 1 }),
      glass: new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.06, metalness: 0, transmission: 1, ior: 1.5, thickness: 2 }),
      wireframe: new THREE.MeshBasicMaterial({ color: 0xd8d8d8, wireframe: true }),
      normal: new THREE.MeshNormalMaterial(),
    };
    this.mesh = new THREE.Mesh(this.geometry, this.materials.matte);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.sectionLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false }));
    this.sectionLines.renderOrder = 10;
    this.sectionLines.frustumCulled = false;
    this.problemLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false }));
    this.problemLines.renderOrder = 11;
    this.problemLines.frustumCulled = false;
    const receiver = () => {
      const g = new THREE.Group();
      const quad = new THREE.PlaneGeometry(1, 1);
      g.add(new THREE.Mesh(quad, new THREE.MeshBasicMaterial({ color: 0xd6d6d6, side: THREE.DoubleSide })));
      const sm = new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.8, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
      this.shadowMats.push(sm);
      const over = new THREE.Mesh(quad, sm);
      over.receiveShadow = true;
      g.add(over);
      return g;
    };
    this.floor = receiver();
    this.floor.rotation.x = -Math.PI / 2;
    this.back = receiver();
    this.sun.castShadow = true;
    this.group.add(this.mesh, this.sectionLines, this.problemLines, this.sun, this.sun.target, this.hemi, this.floor, this.back);
    this.group.visible = false;
    scene.add(this.group);
  }

  /** Replace the displayed geometry with a new build. */
  setResult(r: BuildResult): void {
    this.result = r;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(r.mesh.positions, 3));
    g.setIndex(new THREE.BufferAttribute(r.mesh.indices, 1));
    if (r.normals) g.setAttribute('normal', new THREE.BufferAttribute(r.normals, 3));
    else g.computeVertexNormals();
    this.geometry.dispose();
    this.geometry = g;
    this.mesh.geometry = g;
    this.exploded?.dispose();
    this.exploded = null;
    this.voxelKey = '';
    // field cloud (materialization timeline)
    if (this.cloud) {
      this.cloud.geometry.dispose();
      this.group.remove(this.cloud);
      this.cloud = null;
    }
    if (r.field) {
      const f = r.field;
      const [nx, ny] = f.dims;
      const total = f.data.length;
      let n = 0;
      for (let k = 0; k < total; k++) if (f.data[k] > 0.02) n++;
      const stride = Math.max(1, Math.ceil(n / 120000));
      const pos: number[] = [], col: number[] = [];
      let seen = 0;
      for (let k = 0; k < total; k++) {
        const v = f.data[k];
        if (!(v > 0.02)) continue;
        if (seen++ % stride) continue;
        const x = k % nx, y = Math.floor(k / nx) % ny, z = Math.floor(k / (nx * ny));
        pos.push(f.origin[0] + x * f.cell, f.origin[1] + y * f.cell, f.origin[2] + z * f.cell);
        const gch = Math.min(1, 0.15 + 0.85 * v);
        col.push(gch, gch, gch);
      }
      const cg = new THREE.BufferGeometry();
      cg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      cg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      this.cloud = new THREE.Points(cg, this.cloudMat);
      this.cloud.frustumCulled = false;
      this.group.add(this.cloud);
    }
    const bb = r.stats.bbox;
    const c = new THREE.Vector3((bb.min[0] + bb.max[0]) / 2, (bb.min[1] + bb.max[1]) / 2, (bb.min[2] + bb.max[2]) / 2);
    const rad = Math.max(1e-6, Math.hypot(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]) / 2);
    if (r.stats.faces === 0 && r.domain) {
      const d = r.domain;
      c.set(d.origin[0] + ((d.dims[0] - 1) * d.cell) / 2, d.origin[1] + ((d.dims[1] - 1) * d.cell) / 2, d.origin[2] + ((d.dims[2] - 1) * d.cell) / 2);
      this.sphere.set(c, (Math.max(...d.dims) * d.cell) / 2);
    } else this.sphere.set(c, rad);
  }

  private material(cfg: ExperimentConfig, flat: boolean, doubleSide: boolean): THREE.Material {
    const m = this.materials[cfg.sculpture.render.material];
    const side = doubleSide ? THREE.DoubleSide : THREE.FrontSide;
    const anyM = m as THREE.MeshStandardMaterial;
    if ('flatShading' in anyM && anyM.flatShading !== flat) {
      anyM.flatShading = flat;
      m.needsUpdate = true;
    }
    if (m.side !== side) {
      m.side = side;
      m.needsUpdate = true;
    }
    m.clippingPlanes = this.clip.length ? this.clip : null;
    if (m instanceof THREE.MeshPhysicalMaterial && m.transmission > 0) m.thickness = this.sphere.radius * 0.1;
    return m;
  }

  /** Visibility, materials, clipping, sections, lights for the current configuration. */
  apply(cfg: ExperimentConfig, eff: Effective, active: boolean): void {
    this.group.visible = active;
    if (!active) {
      this.root.visible = true;
      if (this.scene.background) this.scene.background = null;
      this.scene.environment = null;
      return;
    }
    const sc = cfg.sculpture;
    const r = this.result;
    const obs = sc.observation;
    const parts: string[] = [];
    this.root.visible = eff.points > 0;
    const bg = { black: 0x000000, grey: 0x5a5a5a, white: 0xf4f4f4 }[sc.render.background];
    this.scene.background = new THREE.Color(bg);
    const envNeeded = ['metal', 'glass', 'ceramic'].includes(sc.render.material);
    if (envNeeded && !this.env) {
      const pm = new THREE.PMREMGenerator(this.renderer);
      this.env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
      pm.dispose();
    }
    this.scene.environment = envNeeded ? this.env : null;
    if (this.cloud) {
      this.cloud.visible = eff.field > 0;
      this.cloudMat.opacity = 0.85 * eff.field;
    }
    // ── clipping ──
    const c = this.sphere.center;
    const ext = this.sphere.radius;
    this.clip = [];
    const sweep = eff.section;
    const sectionOn = obs === 'section' || sweep !== null;
    if (obs === 'interior') {
      const pl = sectionPlane(sc.section.axis, [c.x, c.y, c.z], 0, sc.section.tilt);
      this.clip.push(new THREE.Plane(new THREE.Vector3(...pl.normal).negate(), new THREE.Vector3(...pl.normal).dot(new THREE.Vector3(...pl.origin))));
    }
    const at = sweep ?? sc.section.position;
    // offsets are fractions of the half extent of the bounding box along the section normal
    const n0 = sectionPlane(sc.section.axis, [c.x, c.y, c.z], 0, sc.section.tilt).normal;
    const bb = r && r.stats.faces > 0 ? r.stats.bbox : null;
    const extN = bb ? Math.max(1e-6, n0.reduce((acc, nk, k) => acc + (Math.abs(nk) * (bb.max[k] - bb.min[k])) / 2, 0) * 1.0001) : ext;
    if (sectionOn && sc.section.clip) {
      const pl = sectionPlane(sc.section.axis, [c.x, c.y, c.z], at * extN, sc.section.tilt);
      const n = new THREE.Vector3(...pl.normal), o = new THREE.Vector3(...pl.origin);
      if (sc.section.thickness > 0) {
        const h = sc.section.thickness * extN;
        this.clip.push(new THREE.Plane(n.clone().negate(), n.dot(o) + h), new THREE.Plane(n.clone(), -n.dot(o) + h));
      } else this.clip.push(new THREE.Plane(n.clone().negate(), n.dot(o)));
    }
    // ── mesh / voxels ──
    const flat = r ? r.shading === 'flat' : true;
    const mat = this.material(cfg, flat, this.clip.length > 0 || (r ? r.stats.boundaryEdges > 0 : false));
    this.mesh.material = mat;
    const voxelView = r?.mode === 'voxel' && r.occ && (sc.voxel.view !== 'all' || sc.voxel.size < 1 || obs === 'exploded');
    this.mesh.visible = !!r && eff.mesh && !voxelView;
    if (this.voxels) this.voxels.visible = false;
    if (r && voxelView && eff.mesh) this.showVoxels(r, cfg, mat, obs === 'exploded');
    // exploded components (isosurface, subtraction, relief, crease)
    if (r && obs === 'exploded' && !voxelView && r.mode !== 'strata' && r.stats.components > 1) {
      if (!this.exploded) {
        const cen = componentCentroids(r.mesh, r.stats.faceComponent, r.stats.components);
        const P = r.mesh.positions, I = r.mesh.indices;
        const comp = new Int32Array(P.length / 3).fill(-1);
        for (let f = 0; f < I.length / 3; f++) for (let k = 0; k < 3; k++) comp[I[3 * f + k]] = r.stats.faceComponent[f];
        const q = new Float32Array(P.length);
        for (let v = 0; v < P.length / 3; v++) {
          const id = Math.max(0, comp[v]);
          for (let a = 0; a < 3; a++) q[3 * v + a] = P[3 * v + a] + (cen[3 * id + a] - [c.x, c.y, c.z][a]) * 0.8;
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(q, 3));
        g.setIndex(new THREE.BufferAttribute(I, 1));
        if (r.normals) g.setAttribute('normal', new THREE.BufferAttribute(r.normals, 3));
        else g.computeVertexNormals();
        this.exploded = g;
      }
      this.mesh.geometry = this.exploded;
      parts.push(`exploded: ${r.stats.components} connected components moved apart from the centre (×0.8)`);
    } else {
      this.mesh.geometry = this.geometry;
      if (r && obs === 'exploded' && r.mode !== 'strata' && !voxelView) parts.push('exploded: a single connected component (nothing to separate)');
    }
    // ── sections ──
    this.sections = [];
    const segs: number[] = [];
    if (r && sectionOn && r.stats.faces > 0) {
      const count = sweep !== null ? 1 : Math.max(1, Math.min(32, Math.floor(sc.section.count)));
      for (let k = 0; k < count; k++) {
        const off = at + (k - (count - 1) / 2) * sc.section.spacing;
        const pl = sectionPlane(sc.section.axis, [c.x, c.y, c.z], off * extN, sc.section.tilt);
        const res = sliceMesh(r.mesh, pl);
        this.sections.push({ plane: pl, result: res, at: off });
        for (const l of res.loops)
          for (let q = 0; q < l.length / 2; q++) {
            const j = (q + 1) % (l.length / 2);
            for (const idx of [q, j]) for (let a = 0; a < 3; a++) segs.push(pl.origin[a] + l[2 * idx] * pl.u[a] + l[2 * idx + 1] * pl.v[a]);
          }
      }
    }
    this.sectionLines.geometry.dispose();
    this.sectionLines.geometry = new THREE.BufferGeometry();
    this.sectionLines.geometry.setAttribute('position', new THREE.Float32BufferAttribute(segs, 3));
    this.sectionLines.visible = segs.length > 0;
    (this.sectionLines.material as THREE.LineBasicMaterial).color.set(sc.render.background === 'white' ? 0x000000 : 0xffffff);
    // ── inspection: open / non-manifold edges ──
    const pe: number[] = [];
    if (r && obs === 'inspect') {
      const P = r.mesh.positions, E = r.stats.problemEdges;
      for (let k = 0; k < E.length; k++) pe.push(P[3 * E[k]], P[3 * E[k] + 1], P[3 * E[k] + 2]);
    }
    this.problemLines.geometry.dispose();
    this.problemLines.geometry = new THREE.BufferGeometry();
    this.problemLines.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pe, 3));
    this.problemLines.visible = pe.length > 0;
    (this.problemLines.material as THREE.LineBasicMaterial).color.set(sc.render.background === 'white' ? 0x000000 : 0xffffff);
    // ── lights & shadows ──
    const R = sc.render;
    const az = THREE.MathUtils.degToRad(R.azimuth), el = THREE.MathUtils.degToRad(R.elevation);
    const d = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    const dist = ext * 3;
    this.sun.position.copy(c).addScaledVector(d, dist);
    this.sun.target.position.copy(c);
    this.sun.target.updateMatrixWorld();
    this.sun.intensity = R.intensity;
    const shadowsOn = R.shadows || obs === 'shadow';
    this.sun.castShadow = shadowsOn;
    this.mesh.castShadow = shadowsOn;
    const cam = this.sun.shadow.camera;
    const half = ext * 2.6;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.near = Math.max(1e-3, dist - half * 2);
    cam.far = dist + half * 2;
    cam.updateProjectionMatrix();
    if (this.sun.shadow.mapSize.x !== 2048) this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = ext * 0.004;
    const span = ext * 5;
    this.floor.visible = obs === 'shadow';
    this.back.visible = obs === 'shadow';
    this.floor.position.set(c.x, c.y - ext * 1.02, c.z);
    this.back.position.set(c.x, c.y, c.z - ext * 1.02);
    this.floor.scale.set(span, span, 1);
    this.back.scale.set(span, span, 1);
    for (const sm of this.shadowMats) sm.opacity = 0.8;
    if (r) parts.unshift(r.rule);
    this.info = parts.join('\n');
  }

  private showVoxels(r: BuildResult, cfg: ExperimentConfig, mat: THREE.Material, layers: boolean): void {
    const v = cfg.sculpture.voxel;
    const o = r.occ!;
    const view = layers ? 'layers' : v.view;
    const key = `${r.id}|${view}|${v.size}`;
    if (key !== this.voxelKey) {
      this.voxelKey = key;
      const occ = { ...o, count: 0 };
      const list = voxelList(occ, view === 'exterior' ? 'exterior' : view === 'interior' ? 'interior' : 'all');
      const midX = Math.floor(o.dims[0] / 2);
      const keep: number[] = [];
      for (let k = 0; k < list.length; k += 3) if (view !== 'half' || list[k] <= midX) keep.push(k);
      if (!this.voxels || this.voxels.instanceMatrix.count < keep.length) {
        this.voxels?.removeFromParent();
        this.voxels?.geometry.dispose();
        this.voxels?.dispose();
        this.voxels = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, Math.max(64, keep.length));
        this.voxels.castShadow = true;
        this.voxels.receiveShadow = true;
        this.voxels.frustumCulled = false;
        this.group.add(this.voxels);
      }
      const m = new THREE.Matrix4();
      const s = o.cell * Math.max(0.05, Math.min(1, v.size));
      keep.forEach((k, n) => {
        const x = list[k], y = list[k + 1], z = list[k + 2];
        const lift = view === 'layers' ? z * o.cell * 0.6 : 0;
        m.makeScale(s, s, s).setPosition(o.origin[0] + x * o.cell, o.origin[1] + y * o.cell, o.origin[2] + z * o.cell + lift);
        this.voxels!.setMatrixAt(n, m);
      });
      this.voxels.count = keep.length;
      this.voxels.instanceMatrix.needsUpdate = true;
    }
    this.voxels!.material = mat;
    this.voxels!.visible = true;
  }

  bounds(): THREE.Sphere {
    return this.sphere.clone();
  }

  dispose(): void {
    this.geometry.dispose();
    this.exploded?.dispose();
    this.voxels?.geometry.dispose();
    this.voxels?.dispose();
    this.cloud?.geometry.dispose();
    this.cloudMat.dispose();
    this.sectionLines.geometry.dispose();
    this.problemLines.geometry.dispose();
    for (const m of Object.values(this.materials)) m.dispose();
    for (const m of this.shadowMats) m.dispose();
    this.env?.dispose();
    this.sun.shadow.map?.dispose();
    this.scene.remove(this.group);
  }
}
