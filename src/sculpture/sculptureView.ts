import type * as THREE from 'three';
import type { EncodedText } from '../encoding';
import type { ExperimentConfig, SculptMode } from '../state/config';
import { SculptureClient } from './client';
import type { BuildJob, BuildResult } from './job';
import { SculptureLayer } from './sculptureLayer';
import type { PlacedSection } from './sculptureLayer';
import { effective } from './timeline';
import { validateMesh } from './exportMesh';
import type { ValidationItem } from './exportMesh';

export interface ViewInput {
  enc: EncodedText;
  pos: Float32Array;
  mask: Uint8Array | null;
}

/** Modes whose cost depends on the lattice resolution (preview builds make sense). */
export function previewable(cfg: ExperimentConfig, mode: SculptMode): boolean {
  const sc = cfg.sculpture;
  return mode === 'voxel' || mode === 'isosurface' || mode === 'strata' || (mode === 'subtraction' && sc.subtraction.kind === 'volume');
}

export function finalResolution(cfg: ExperimentConfig, mode: SculptMode): number {
  return mode === 'strata' ? cfg.sculpture.strata.resolution : cfg.sculpture.volume.resolution;
}

/** Cheap content signature of the input geometry (positions + mask + count). */
function signature(inp: ViewInput): string {
  const p = inp.pos;
  let a = 0, b = 0;
  for (let k = 0; k < p.length; k++) {
    const v = p[k];
    a += v * ((k % 97) + 1);
    b = (b * 31 + Math.round(v * 4096)) | 0;
  }
  let m = 0;
  if (inp.mask) for (let k = 0; k < inp.mask.length; k++) m = (m * 33 + inp.mask[k]) | 0;
  return `${inp.enc.count}|${inp.enc.raw.length}|${a.toPrecision(12)}|${b}|${m}|${inp.enc.n}`;
}

/**
 * One sculpture view: build scheduling (preview while interacting, final
 * resolution after 350 ms of rest or when playback stops) and its display layer.
 * A build is requested only when its inputs change: view-only settings
 * (observation, sections, material, light) never trigger a rebuild.
 */
export class SculptureView {
  readonly client: SculptureClient;
  readonly layer: SculptureLayer;
  job: BuildJob | null = null;
  private key = '';
  private finalKey = '';
  private timer = 0;
  private timerKey = '';
  builds = 0;
  error = '';
  onUpdate: ((r: BuildResult) => void) | null = null;

  constructor(tag: string, renderer: THREE.WebGLRenderer, scene: THREE.Scene, root: THREE.Object3D) {
    this.client = new SculptureClient(tag);
    this.layer = new SculptureLayer(renderer, scene, root);
    this.client.onResult = (r, job) => {
      this.layer.setResult(r);
      this.job = job;
      this.builds++;
      this.error = '';
      this.onUpdate?.(r);
    };
    this.client.onError = (msg) => {
      this.error = msg;
    };
  }

  get result(): BuildResult | null {
    return this.layer.result;
  }

  get sections(): PlacedSection[] {
    return this.layer.sections;
  }

  get isPreview(): boolean {
    return !!this.job && this.job.resolution !== this.job.finalResolution;
  }

  /** Request builds for the current configuration (no-op when nothing relevant changed). */
  schedule(cfg: ExperimentConfig, mode: SculptMode, inp: ViewInput, shared: BuildJob['shared'], playing: boolean, force = false): void {
    const sc = cfg.sculpture;
    const eff = effective(sc, mode);
    const volumeMode = mode === 'voxel' || mode === 'isosurface';
    const stripped = {
      mode,
      preview: sc.preview,
      volume: sc.volume,
      voxel: { threshold: sc.voxel.threshold, invert: sc.voxel.invert, fill: sc.voxel.fill },
      iso: sc.iso,
      strata: sc.strata,
      subtraction: sc.subtraction,
      surface: sc.surface,
      studio: mode === 'crease' ? { crease: cfg.studio.crease } : { field: cfg.studio.field, relief: cfg.studio.relief },
      eff: { threshold: eff.threshold, progress: eff.progress, thickness: eff.thickness },
      wantField: volumeMode && eff.field > 0,
      shared,
    };
    const key = JSON.stringify(stripped) + signature(inp);
    if (force) this.finalKey = '';
    if (key === this.finalKey) return;
    const make = (resolution: number): Omit<BuildJob, 'id'> => ({
      mode,
      sculpture: JSON.parse(JSON.stringify(sc)),
      studio: JSON.parse(JSON.stringify({ field: cfg.studio.field, relief: cfg.studio.relief, crease: cfg.studio.crease })),
      resolution,
      finalResolution: finalResolution(cfg, mode),
      eff: stripped.eff,
      input: {
        pos: inp.pos.slice(),
        mask: inp.mask ? inp.mask.slice() : null,
        count: inp.enc.count,
        S: inp.enc.S,
        C: inp.enc.C,
        R: inp.enc.R,
        D: inp.enc.D,
        prev: inp.enc.prev,
        units: inp.enc.units as string[],
      },
      shared,
      wantField: stripped.wantField,
    });
    const fin = finalResolution(cfg, mode);
    const canPreview = previewable(cfg, mode) && sc.preview < fin;
    const changed = key !== this.key;
    this.key = key;
    if (!canPreview || (!this.layer.result && !playing)) {
      this.clearTimer();
      this.finalKey = key;
      this.client.request(make(fin));
      return;
    }
    if (changed) {
      this.clearTimer();
      this.finalKey = ''; // the latest request is a preview: a final build is still owed
      this.client.request(make(sc.preview));
    }
    if (playing) this.clearTimer();
    else if (this.timerKey !== key) {
      // final resolution after a quiet period (not reset by calls that change nothing)
      this.clearTimer();
      const job = make(fin);
      this.timerKey = key;
      this.timer = window.setTimeout(() => {
        this.timerKey = '';
        this.finalKey = key;
        this.client.request(job);
      }, 350);
    }
  }

  private clearTimer(): void {
    clearTimeout(this.timer);
    this.timerKey = '';
  }

  apply(cfg: ExperimentConfig, mode: SculptMode, active: boolean): void {
    this.layer.apply(cfg, effective(cfg.sculpture, mode), active);
  }

  validation(): ValidationItem[] | null {
    const r = this.result;
    return r ? validateMesh(r.stats, r.thin) : null;
  }

  /** Geometry inspector text. */
  inspector(collapsed: boolean, label: string): string {
    const r = this.result;
    const head = `${collapsed ? '▸' : '▾'} GEOMETRY INSPECTOR${label ? ` · ${label}` : ''}`;
    if (collapsed) return head;
    if (!r) return `${head}\n${this.client.working ? 'building…' : this.error || 'no mesh'}`;
    const s = r.stats;
    const f = (x: number, d = 4) => (Math.abs(x) >= 1e4 || (Math.abs(x) < 1e-3 && x !== 0) ? x.toExponential(3) : x.toFixed(d));
    const bb = s.bbox;
    const size = [0, 1, 2].map((a) => f(bb.max[a] - bb.min[a], 2)).join(' × ');
    const job = this.job;
    const lines = [
      head,
      `mode                ${r.mode}${job ? ` · lattice ${job.resolution}${this.isPreview ? ` (preview → ${job.finalResolution})` : ''}` : ''}`,
      `vertices / faces    ${s.vertices} / ${s.faces}`,
      `bounding box        ${size}`,
      `surface area        ${f(s.area)}`,
      `volume              ${s.volume !== null ? f(s.volume) : `— (${s.closed ? 'orientation conflicts' : 'mesh not closed'})`}`,
      `connected parts     ${s.components}${s.closed ? `   genus Σ ${s.genus}` : ''}`,
      `occupancy / void    ${r.occupancyRatio !== null ? `${(r.occupancyRatio * 100).toFixed(2)}% / ${((1 - r.occupancyRatio) * 100).toFixed(2)}% of bbox` : '—'}`,
      `enclosed cavities   ${r.cavities ? `${r.cavities.count} (${r.cavities.voxels} cells)` : '—'}`,
      `boundary edges      ${s.boundaryEdges}`,
      `non-manifold edges  ${s.nonManifoldEdges}`,
      `orientation errors  ${s.orientationConflicts}`,
      `degenerate faces    ${s.degenerateFaces}`,
      `non-finite values   ${s.nonFinite}`,
      `thin material       ${r.thin ? `${r.thin.thin} / ${r.thin.solid} cells below ${f(r.thin.minWall, 3)}` : '—'}`,
      `units inside        ${r.unitsInside !== null ? `${(r.unitsInside * 100).toFixed(1)}% of units lie in the material` : '—'}`,
      `traceability        ${r.trace}`,
      `note                density → surface is not one-to-one: many texts give the same field, and a level set discards the field off the surface`,
      `rule                ${r.rule}`,
      `build               ${r.ms.toFixed(0)} ms · ${this.client.mode}${this.client.working ? ' · building…' : ''}`,
    ];
    if (r.layers) lines.splice(8, 0, `layers              ${r.layers.length}`);
    for (const w of r.warnings) lines.push(`warning             ${w}`);
    return lines.join('\n');
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.client.dispose();
    this.layer.dispose();
  }
}

/**
 * Draws geometric sections as filled regions (even–odd: holes stay empty)
 * with their contour lines, area and loop counts. One tile per section,
 * common scale = the bounding diameter of the sculpture.
 */
export function drawSections(cv: HTMLCanvasElement, sections: PlacedSection[], extent: number, dark: boolean): void {
  const ctx = cv.getContext('2d')!;
  const W = cv.width, H = cv.height;
  ctx.fillStyle = dark ? '#000' : '#fff';
  ctx.fillRect(0, 0, W, H);
  const n = sections.length;
  if (!n) return;
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const tw = W / cols, th = H / rows;
  const fg = dark ? '#fff' : '#000';
  const fill = dark ? 'rgba(255,255,255,0.28)' : 'rgba(0,0,0,0.2)';
  const scale = (Math.min(tw, th) * 0.86) / Math.max(1e-9, 2 * extent);
  const font = Math.max(9, Math.round(Math.min(tw, th) / 18));
  ctx.font = `${font}px ui-monospace, monospace`;
  sections.forEach((s, k) => {
    const cx = (k % cols) * tw + tw / 2;
    const cy = Math.floor(k / cols) * th + th / 2;
    ctx.save();
    ctx.beginPath();
    ctx.rect((k % cols) * tw, Math.floor(k / cols) * th, tw, th);
    ctx.clip();
    ctx.beginPath();
    for (const l of s.result.loops) {
      for (let q = 0; q < l.length / 2; q++) {
        const x = cx + l[2 * q] * scale, y = cy - l[2 * q + 1] * scale;
        if (q === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    }
    ctx.fillStyle = fill;
    ctx.fill('evenodd');
    ctx.strokeStyle = fg;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = fg;
    const r = s.result;
    ctx.fillText(`${s.at >= 0 ? '+' : ''}${s.at.toFixed(3)}  A ${r.area.toPrecision(4)}`, (k % cols) * tw + 4, Math.floor(k / cols) * th + font + 2);
    ctx.fillText(`${r.outer} closed · ${r.holes} voids${r.open ? ` · ${r.open} open` : ''}`, (k % cols) * tw + 4, Math.floor(k / cols) * th + 2 * font + 4);
    ctx.restore();
    ctx.strokeStyle = dark ? '#333' : '#ccc';
    ctx.strokeRect((k % cols) * tw + 0.5, Math.floor(k / cols) * th + 0.5, tw - 1, th - 1);
  });
}
