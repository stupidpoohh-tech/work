import type { MappingParams, StructureSpec } from '../mapping/types';
import type { LoopMode } from '../transformation/player';

export type ProjectionMode = 'perspective' | 'orthographic';
export type RenderMode = 'points' | 'sequential' | 'recurrence' | 'combined';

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
  };
}

export function defaultConfig(): ExperimentConfig {
  return {
    version: 1,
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
    rendering: { mode: 'points', pointSize: 2, pointOpacity: 0.9, lineOpacity: 0.25 },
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
  return walk(base, loaded) as ExperimentConfig;
}

export function cloneConfig(c: ExperimentConfig): ExperimentConfig {
  return JSON.parse(JSON.stringify(c)) as ExperimentConfig;
}
