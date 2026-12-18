import type { MappingParams, StructureSpec } from '../mapping/types';
import type { LoopMode } from '../transformation/player';
import type { AxisId, PlaneId } from '../hyper/axes';
import { DEFAULT_ORDER, isPlaneOrder } from '../hyper/axes';
import type { Normalize4Settings, Stats4 } from '../hyper/normalize4';
import type { Projection4Settings } from '../hyper/project4';

export type ProjectionMode = 'perspective' | 'orthographic';
export type RenderMode = 'points' | 'sequential' | 'recurrence' | 'combined';
/** Laboratory mode: Phase 1–3 spatial transformation, or Phase 4 4D projection. */
export type LabMode = 'transform3d' | 'hyper4d';
/** Colour channels. None of them is semantic: each is an encoding value or a projection quantity. */
export type ColorMode = 'mono' | 'sequence' | 'S' | 'C' | 'R' | 'D' | 'hidden';
export type Palette = 'gray' | 'ramp';

export interface HyperConfig {
  normalization: Normalize4Settings & {
    /** Shared normalization basis. null = statistics of the current text. */
    reference: Stats4 | null;
  };
  rotation: {
    /** Angles in degrees, in PLANES order (SC, SR, SD, CR, CD, RD). */
    angles: [number, number, number, number, number, number];
    /** Application order of the six plane rotations. */
    order: PlaneId[];
    /** Per-plane auto rotation. */
    auto: [boolean, boolean, boolean, boolean, boolean, boolean];
    /** Per-plane auto rotation speed, degrees per second. */
    speed: [number, number, number, number, number, number];
    /** Global multiplier on all auto rotation speeds. */
    multiplier: number;
  };
  projection: Projection4Settings;
  /** Projection study: cycle through projection methods at fixed rotation. */
  projectionCycle: { enabled: boolean; interval: number };
  inspector: {
    /** Coincidence tolerance in normalized 4D units (3D / direct 2D measurement). */
    tolerance: number;
    /** Coincidence tolerance in screen pixels (4D → 3D → 2D measurement). */
    screenTolerance: number;
  };
}

export interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
  up: [number, number, number];
  zoom: number;
}

/**
 * Every rule and parameter that determines a result.
 * Same text + same ExperimentConfig ⇒ identical coordinates and image.
 */
export interface ExperimentConfig {
  version: 1;
  mode: LabMode;
  encoding: { n: number };
  mapping: MappingParams;
  transformation: {
    from: StructureSpec;
    to: StructureSpec;
    easing: string;
    t: number;
    loop: LoopMode;
    speed: number;
    direction: 1 | -1;
  };
  observation: {
    projection: ProjectionMode;
    /** Re-frame the camera (keeping its direction) when the structure changes. */
    autoFit: boolean;
    camera: CameraPose | null;
  };
  rendering: {
    mode: RenderMode;
    pointSize: number;
    pointOpacity: number;
    lineOpacity: number;
    color: ColorMode;
    palette: Palette;
  };
  hyper: HyperConfig;
}

export function defaultHyper(): HyperConfig {
  return {
    normalization: {
      mode: 'minmax',
      center: 'mid',
      fixedRef: [100, 100, 100, 100],
      offset: [0, 0, 0, 0],
      scale: [1, 1, 1, 1],
      weight: [1, 1, 1, 1],
      reference: null,
    },
    rotation: {
      angles: [0, 0, 0, 0, 0, 0],
      order: [...DEFAULT_ORDER],
      auto: [false, false, false, false, false, false],
      speed: [10, 10, 10, 10, 10, 10],
      multiplier: 1,
    },
    projection: {
      kind: '4d-3d',
      method: 'orthographic',
      drop: 'D' as AxisId,
      axes2d: ['S', 'C'],
      distance: 2,
      nearClip: 0.05,
      displayScale: 60,
    },
    projectionCycle: { enabled: false, interval: 3 },
    inspector: { tolerance: 0.002, screenTolerance: 1 },
  };
}

export function defaultConfig(): ExperimentConfig {
  return {
    version: 1,
    mode: 'transform3d',
    encoding: { n: 1 },
    mapping: {
      width: 0,
      spacing: 1,
      radius: 20,
      rotation: 0,
      twist: 0,
      amplitude: 20,
      normalization: 'linear',
      fixedRef: 100,
      scale: [1, 1, 1],
      bindings: { order: 'index', x: 'none', y: 'none', z: 'C', radial: 'R' },
    },
    transformation: {
      from: { layout: 'grid', basis: 'index' },
      to: { layout: 'spiral', basis: 'encoded' },
      easing: 'linear',
      t: 1,
      loop: 'pingpong',
      speed: 1,
      direction: 1,
    },
    observation: { projection: 'perspective', autoFit: true, camera: null },
    rendering: { mode: 'points', pointSize: 2, pointOpacity: 0.9, lineOpacity: 0.25, color: 'mono', palette: 'gray' },
    hyper: defaultHyper(),
  };
}

type Plain = Record<string, unknown>;

function isPlain(v: unknown): v is Plain {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Deep-merge a loaded object onto defaults, keeping only known keys and matching types. */
export function mergeConfig(loaded: unknown, base: ExperimentConfig = defaultConfig()): ExperimentConfig {
  const walk = (b: unknown, l: unknown): unknown => {
    if (l === undefined) return b;
    if (Array.isArray(b)) {
      if (!Array.isArray(l) || l.length !== b.length) return b;
      return b.map((bv, i) => walk(bv, l[i]));
    }
    if (isPlain(b)) {
      if (!isPlain(l)) return b;
      const out: Plain = {};
      for (const k of Object.keys(b)) out[k] = walk(b[k], l[k]);
      return out;
    }
    if (b === null) return isPlain(l) ? l : null; // camera pose
    if (typeof b === typeof l) {
      if (typeof l === 'number' && !Number.isFinite(l)) return b;
      return l;
    }
    return b;
  };
  const merged = walk(base, loaded) as ExperimentConfig;
  // Values the generic walk cannot validate.
  const lh = isPlain(loaded) && isPlain(loaded.hyper) ? loaded.hyper : null;
  const order = lh && isPlain(lh.rotation) ? lh.rotation.order : undefined;
  merged.hyper.rotation.order = isPlaneOrder(order) ? [...order] : [...DEFAULT_ORDER];
  const ref = lh && isPlain(lh.normalization) ? lh.normalization.reference : undefined;
  merged.hyper.normalization.reference = isStats4(ref) ? ref : null;
  return merged;
}

function isStats4(v: unknown): v is Stats4 {
  return (
    Array.isArray(v) &&
    v.length === 4 &&
    v.every((s) => isPlain(s) && ['min', 'max', 'mean', 'std'].every((k) => typeof s[k] === 'number' && Number.isFinite(s[k] as number)))
  );
}

export function cloneConfig(c: ExperimentConfig): ExperimentConfig {
  return JSON.parse(JSON.stringify(c)) as ExperimentConfig;
}
