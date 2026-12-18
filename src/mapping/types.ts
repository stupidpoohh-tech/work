import type { EncodingField } from '../encoding/types';

export type LayoutId =
  | 'linear'
  | 'grid'
  | 'polar'
  | 'spiral'
  | 'cylindrical'
  | 'spherical'
  | 'cubic';

/** A binding source: an encoding field, or nothing. */
export type Source = EncodingField | 'none';

export type NormalizationMode = 'linear' | 'log' | 'fixed';

/**
 * Which encoding value drives which part of the structure.
 *
 *  order  – the value that places a unit inside the layout's topology
 *           (position on the line, grid cell, ring slot, spiral arc …).
 *           Raw (un-normalized) value; `index` reproduces text order.
 *  x/y/z  – additive displacement along the world axes, normalized.
 *  radial – additive displacement along the radius (radial layouts only),
 *           normalized.
 */
export interface Bindings {
  order: EncodingField;
  x: Source;
  y: Source;
  z: Source;
  radial: Source;
}

/** Mapping parameters shared by every layout function. */
export interface MappingParams {
  /** Units per row / ring / turn / layer side. */
  width: number;
  /** Distance between neighbouring slots. */
  spacing: number;
  /** Base radius for radial layouts. */
  radius: number;
  /** Rotation offset in degrees (in-plane for linear/grid, angular for radial). */
  rotation: number;
  /** Additional rotation per row/ring/layer in degrees. */
  twist: number;
  /** Displacement amplitude applied to normalized x/y/z/radial channels. */
  amplitude: number;
  normalization: NormalizationMode;
  /** Divisor for fixed-scale normalization (value / fixedRef). Independent of the data. */
  fixedRef: number;
  /** Per-coordinate scale applied last. */
  scale: [number, number, number];
  bindings: Bindings;
}

/** Index-only bindings: the structure is determined by text order alone. */
export const INDEX_ONLY_BINDINGS: Bindings = {
  order: 'index',
  x: 'none',
  y: 'none',
  z: 'none',
  radial: 'none',
};

export type Basis = 'index' | 'encoded';

/** A complete structure: layout + whether S/C/R/D bindings apply. */
export interface StructureSpec {
  layout: LayoutId;
  basis: Basis;
}

/** Inputs prepared once per structure and passed to every layout function. */
export interface LayoutInput {
  count: number;
  /** Raw order value per unit. */
  order: Float64Array;
  /** Normalized channel values (0 when the channel is 'none'). */
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  radial: Float64Array;
  params: MappingParams;
}

/** A layout writes xyz triples for every unit into `out` (length 3·count). */
export type LayoutFn = (input: LayoutInput, out: Float32Array) => void;

export interface LayoutDef {
  id: LayoutId;
  label: string;
  /** Whether the index-only form is planar (z = 0). */
  dims: 1 | 2 | 3;
  usesRadial: boolean;
  /** Whether the `width` parameter affects this layout. */
  usesWidth: boolean;
  fn: LayoutFn;
  /** Short description of the index-only topology. */
  rule: string;
}
