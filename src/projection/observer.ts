import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CameraPose, ProjectionMode } from '../state/config';

export type ViewPreset = 'front' | 'side' | 'top' | 'iso';

const VIEW_DIRS: Record<ViewPreset, THREE.Vector3> = {
  front: new THREE.Vector3(0, 0, 1),
  side: new THREE.Vector3(1, 0, 0),
  top: new THREE.Vector3(0, 1, 0),
  iso: new THREE.Vector3(1, 0.8, 1).normalize(),
};

/**
 * Observation engine.
 *
 * Moves and projects the camera only. It never touches sculpture
 * coordinates: changing the view is observation, not transformation.
 */
export class Observer {
  readonly perspective: THREE.PerspectiveCamera;
  readonly orthographic: THREE.OrthographicCamera;
  readonly controls: OrbitControls;
  mode: ProjectionMode = 'perspective';
  private bounds = new THREE.Sphere(new THREE.Vector3(), 1);
  private aspect = 1;
  /** Orthographic half-height at zoom 1; set when the view is framed. */
  private orthoBase = 50;
  onChange: (() => void) | null = null;

  constructor(dom: HTMLElement) {
    this.perspective = new THREE.PerspectiveCamera(40, 1, 0.01, 1e6);
    this.orthographic = new THREE.OrthographicCamera(-1, 1, 1, -1, -1e6, 1e6);
    this.perspective.position.set(0, 0, 100);
    this.orthographic.position.set(0, 0, 100);
    this.controls = new OrbitControls(this.perspective, dom);
    this.controls.enableDamping = false;
    this.controls.screenSpacePanning = true;
    this.controls.addEventListener('change', () => this.onChange?.());
  }

  get camera(): THREE.Camera {
    return this.mode === 'perspective' ? this.perspective : this.orthographic;
  }

  resize(width: number, height: number): void {
    this.aspect = width / Math.max(1, height);
    this.perspective.aspect = this.aspect;
    this.perspective.updateProjectionMatrix();
    this.updateOrthoFrustum();
  }

  setBounds(sphere: THREE.Sphere): void {
    this.bounds.copy(sphere);
    if (!(this.bounds.radius > 0) || !Number.isFinite(this.bounds.radius)) this.bounds.radius = 1;
  }

  /** Half-height of the orthographic frustum at zoom 1 (follows the bounds). */
  private orthoHalfHeight(): number {
    return this.orthoBase;
  }

  private updateOrthoFrustum(): void {
    const h = this.orthoHalfHeight();
    const o = this.orthographic;
    o.left = -h * this.aspect;
    o.right = h * this.aspect;
    o.top = h;
    o.bottom = -h;
    o.updateProjectionMatrix();
  }

  setProjection(mode: ProjectionMode): void {
    if (mode === this.mode) return;
    const from = this.camera;
    const target = this.controls.target.clone();
    const dist = from.position.distanceTo(target);
    this.mode = mode;
    const to = this.camera;
    to.position.copy(from.position);
    to.up.copy(from.up);
    if (mode === 'orthographic') {
      // Match apparent size: visible half-height at the target distance.
      const visible = dist * Math.tan(THREE.MathUtils.degToRad(this.perspective.fov / 2));
      this.updateOrthoFrustum();
      this.orthographic.zoom = this.orthoHalfHeight() / Math.max(1e-6, visible);
      this.orthographic.updateProjectionMatrix();
    } else {
      const visible = this.orthoHalfHeight() / this.orthographic.zoom;
      const d = visible / Math.tan(THREE.MathUtils.degToRad(this.perspective.fov / 2));
      const dir = to.position.clone().sub(target).normalize();
      to.position.copy(target).addScaledVector(dir, d);
    }
    this.controls.object = to;
    this.controls.update();
    this.onChange?.();
  }

  /** Place the camera on a preset axis around the current bounds. */
  setView(view: ViewPreset): void {
    const dir = VIEW_DIRS[view];
    const c = this.bounds.center;
    const fitDist = this.bounds.radius / Math.sin(THREE.MathUtils.degToRad(this.perspective.fov / 2)) * 1.05;
    for (const cam of [this.perspective, this.orthographic]) {
      cam.up.set(0, 1, 0);
      if (view === 'top') cam.up.set(0, 0, -1);
      cam.position.copy(c).addScaledVector(dir, fitDist);
    }
    this.orthographic.zoom = 1;
    this.orthoBase = this.bounds.radius * 1.15;
    this.updateOrthoFrustum();
    this.controls.target.copy(c);
    this.controls.update();
    this.onChange?.();
  }

  /** Re-frame the current bounds without changing the viewing direction. */
  fit(): void {
    const cam = this.camera;
    const dir = cam.position.clone().sub(this.controls.target);
    if (dir.lengthSq() < 1e-12) dir.set(0, 0, 1);
    dir.normalize();
    const c = this.bounds.center;
    const fitDist = this.bounds.radius / Math.sin(THREE.MathUtils.degToRad(this.perspective.fov / 2)) * 1.05;
    for (const k of [this.perspective, this.orthographic]) {
      k.up.copy(cam.up);
      k.position.copy(c).addScaledVector(dir, fitDist);
    }
    this.orthographic.zoom = 1;
    this.orthoBase = this.bounds.radius * 1.15;
    this.updateOrthoFrustum();
    this.controls.target.copy(c);
    this.controls.update();
    this.onChange?.();
  }

  /** Allow or lock orbit rotation (locked for direct 4D → 2D observation). */
  setRotateEnabled(v: boolean): void {
    this.controls.enableRotate = v;
  }

  reset(): void {
    this.setView('front');
  }

  getPose(): CameraPose {
    const p = this.camera.position;
    const t = this.controls.target;
    return {
      position: [p.x, p.y, p.z],
      target: [t.x, t.y, t.z],
      up: [this.camera.up.x, this.camera.up.y, this.camera.up.z],
      zoom: this.mode === 'orthographic' ? this.orthographic.zoom : 1,
    };
  }

  setPose(pose: CameraPose): void {
    const cam = this.camera;
    cam.position.set(...pose.position);
    cam.up.set(...pose.up);
    this.controls.target.set(...pose.target);
    if (this.mode === 'orthographic') {
      this.orthographic.zoom = pose.zoom;
      this.updateOrthoFrustum();
    }
    this.controls.update();
    this.onChange?.();
  }
}
