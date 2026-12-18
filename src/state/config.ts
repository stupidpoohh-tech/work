import type { MappingParams, StructureSpec } from '../mapping/types';
import type { LoopMode } from '../transformation/player';
import type { AxisId, PlaneId } from '../hyper/axes';
import { DEFAULT_ORDER, isPlaneOrder } from '../hyper/axes';
import type { Normalize4Settings, Stats4 } from '../hyper/normalize4';
import type { Projection4Settings } from '../hyper/project4';
import type { ArtificialPattern, InputKind } from '../compare/inputs';
import type { DensityScale, FieldNormalization } from '../shader/fieldMath';
import type { RecurrenceRelation } from '../shader/recurrenceMath';
import type { CreaseRule } from '../surface/crease';
import type { DensityWeight } from '../sculpture/volume';
import type { SplitMode } from '../sculpture/segments';
import type { StrataMethod } from '../sculpture/strata';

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
export type StudioMode = 'geometry' | 'shader' | 'surface' | 'projection' | 'sculpture';
export type ShaderMode = 'density' | 'recurrence' | 'contour';
export type SurfaceMode = 'relief' | 'crease' | 'perforation';
export type FieldSource = 'density' | 'recurrence';
export type FieldPlane = 'XY' | 'XZ' | 'ZY';
export type SurfaceMaterial = 'matte' | 'satin' | 'gloss';
export type ShadowTarget = 'geometry' | 'relief' | 'crease' | 'perforation';

/** Phase 5: shader & material transformation. */
export interface StudioConfig {
  mode: StudioMode;
  shader: ShaderMode;
  surface: SurfaceMode;
  input: {
    /** Input of the main view. */
    primary: InputKind;
    /** Split view comparison. */
    compare: boolean;
    secondary: InputKind;
    shuffleSeed: number;
    otherText: string;
    artificial: { pattern: ArtificialPattern; period: number; length: number };
    syncCamera: boolean;
    /** Shared normalization basis (4D statistics and density reference) across both views. */
    syncNormalization: boolean;
  };
  field: {
    plane: FieldPlane;
    bounds: 'auto' | 'fixed';
    fixedHalf: number;
    padding: number;
    radius: number;
    strength: number;
    exposure: number;
    contrast: number;
    threshold: number;
    scale: DensityScale;
    normalization: FieldNormalization;
    reference: number;
    resolution: number;
    invert: boolean;
    overlayPoints: boolean;
  };
  recurrence: {
    relation: RecurrenceRelation;
    intervalMin: number;
    intervalMax: number;
    ngram: number;
    /** Observation window; span 0 = whole matrix. */
    i0: number;
    j0: number;
    span: number;
  };
  contour: {
    source: FieldSource;
    spacing: 'count' | 'interval';
    count: number;
    interval: number;
    width: number;
    threshold: number;
    style: 'continuous' | 'discrete';
  };
  surfaceSource: FieldSource;
  /** Transformation progress of surface modes (flat → deformed / removal). */
  progress: number;
  relief: { height: number; resolution: number; smoothing: number; invert: boolean; lightAzimuth: number; lightElevation: number; material: SurfaceMaterial };
  crease: { rule: CreaseRule; density: number; angle: number; direction: number; scale: number; resolution: number };
  perforation: { style: 'region' | 'halftone'; threshold: number; holeScale: number; invert: boolean; edge: number; thickness: number };
  shadow: {
    target: ShadowTarget;
    light: 'directional' | 'point';
    azimuth: number;
    elevation: number;
    distance: number;
    plane: 'floor' | 'back' | 'side' | 'all';
    contrast: number;
    shadowOnly: boolean;
    mapSize: number;
    cube: number;
  };
}

export function defaultStudio(): StudioConfig {
  return {
    mode: 'geometry',
    shader: 'density',
    surface: 'relief',
    input: {
      primary: 'A',
      compare: false,
      secondary: 'B',
      shuffleSeed: 1,
      otherText: '',
      artificial: { pattern: 'periodic', period: 7, length: 0 },
      syncCamera: true,
      syncNormalization: true,
    },
    field: {
      plane: 'XY', bounds: 'auto', fixedHalf: 60, padding: 0.08, radius: 0.02, strength: 1, exposure: 0, contrast: 1, threshold: 0,
      scale: 'log', normalization: 'auto', reference: 10, resolution: 512, invert: false, overlayPoints: false,
    },
    recurrence: { relation: 'full', intervalMin: 1, intervalMax: 100, ngram: 3, i0: 0, j0: 0, span: 0 },
    contour: { source: 'density', spacing: 'count', count: 12, interval: 0.1, width: 1, threshold: 0.02, style: 'discrete' },
    surfaceSource: 'density',
    progress: 1,
    relief: { height: 0.2, resolution: 256, smoothing: 0.004, invert: false, lightAzimuth: 135, lightElevation: 35, material: 'matte' },
    crease: { rule: 'segment', density: 16, angle: 70, direction: 0, scale: 100, resolution: 256 },
    perforation: { style: 'region', threshold: 0.35, holeScale: 0.025, invert: false, edge: 0.5, thickness: 0 },
    shadow: { target: 'geometry', light: 'directional', azimuth: 40, elevation: 55, distance: 2.5, plane: 'floor', contrast: 0.85, shadowOnly: false, mapSize: 2048, cube: 2 },
  };
}

/** Phase 6: materialization & computational sculpture. */
export type SculptMode = 'voxel' | 'isosurface' | 'strata' | 'subtraction' | 'relief' | 'crease';
export type SculptObservation = 'exterior' | 'interior' | 'section' | 'exploded' | 'shadow' | 'inspect';
export type SculptMaterial = 'matte' | 'black' | 'ceramic' | 'metal' | 'glass' | 'wireframe' | 'normal';
export type TimelineProcess = 'build' | 'threshold' | 'section';

export interface SculptureConfig {
  mode: SculptMode;
  observation: SculptObservation;
  /** Lattice resolution while dragging / playing (preview) and at rest. */
  preview: number;
  volume: {
    resolution: number;
    radius: number;
    strength: number;
    axisScale: [number, number, number];
    weight: DensityWeight;
    normalization: 'auto' | 'fixed';
    reference: number;
  };
  voxel: { threshold: number; invert: boolean; fill: 'solid' | 'shell'; view: 'all' | 'exterior' | 'interior' | 'half' | 'layers'; size: number };
  iso: { isovalue: number; smoothing: number; simplify: number; normals: 'smooth' | 'flat' | 'gradient' };
  strata: {
    split: SplitMode;
    segmentLength: number;
    method: StrataMethod;
    resolution: number;
    threshold: number;
    radius: number;
    scale: number;
    thickness: number;
    spacing: number;
    rotation: number;
    loft: boolean;
    view: 'stack' | 'separated' | 'single' | 'exploded';
    single: number;
    explode: number;
  };
  subtraction: {
    kind: 'plate' | 'volume';
    mode: 'subtractive' | 'additive';
    style: 'region' | 'holes';
    threshold: number;
    holeSize: number;
    thickness: number;
    depth: number;
    invert: boolean;
    minWall: number;
    enforceWall: boolean;
    resolution: number;
  };
  /** Relief / crease geometry: Phase 5 parameters (relief.*, crease.*) plus thickness. */
  surface: { thickness: number; resolution: number };
  section: { axis: 'x' | 'y' | 'z'; position: number; tilt: number; thickness: number; count: number; spacing: number; clip: boolean };
  timeline: { process: TimelineProcess; t: number; direction: 1 | -1; loop: LoopMode; speed: number; from: number; to: number };
  render: { material: SculptMaterial; azimuth: number; elevation: number; intensity: number; shadows: boolean; background: 'black' | 'grey' | 'white' };
  /** Comparison: second view uses another sculpture mode and/or the comparison input. */
  compare: { mode: 'same' | SculptMode; input: 'primary' | 'secondary' };
}

export function defaultSculpture(): SculptureConfig {
  return {
    mode: 'isosurface',
    observation: 'exterior',
    preview: 40,
    volume: { resolution: 72, radius: 0.06, strength: 1, axisScale: [1, 1, 1], weight: 'uniform', normalization: 'auto', reference: 10 },
    voxel: { threshold: 0.25, invert: false, fill: 'solid', view: 'all', size: 1 },
    iso: { isovalue: 0.25, smoothing: 0, simplify: 0, normals: 'smooth' },
    strata: {
      split: 'sentences', segmentLength: 120, method: 'density', resolution: 96, threshold: 0.2, radius: 0.04,
      scale: 100, thickness: 0.02, spacing: 0.01, rotation: 0, loft: false, view: 'stack', single: 0, explode: 3,
    },
    subtraction: {
      kind: 'plate', mode: 'subtractive', style: 'region', threshold: 0.4, holeSize: 0.04, thickness: 0.04, depth: 1,
      invert: false, minWall: 0.01, enforceWall: true, resolution: 256,
    },
    surface: { thickness: 0.02, resolution: 160 },
    section: { axis: 'z', position: 0, tilt: 0, thickness: 0, count: 1, spacing: 0.15, clip: true },
    timeline: { process: 'build', t: 1, direction: 1, loop: 'once', speed: 1, from: 0.05, to: 0.8 },
    render: { material: 'matte', azimuth: 135, elevation: 40, intensity: 2.4, shadows: true, background: 'black' },
    compare: { mode: 'same', input: 'secondary' },
  };
}

export interface ExperimentConfig {
  version: 1;
  mode: LabMode;
  studio: StudioConfig;
  sculpture: SculptureConfig;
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
    studio: defaultStudio(),
    sculpture: defaultSculpture(),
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
