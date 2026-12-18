import type { ExperimentConfig } from '../state/config';
import { DEFAULT_ORDER } from './axes';

/**
 * Experimental presets: sets of conditions, not sculptures.
 * Each preset changes only the parameters listed in `conditions`;
 * everything else (text, normalization, camera …) stays as it is.
 */
export interface HyperPreset {
  id: string;
  label: string;
  conditions: string;
  apply(c: ExperimentConfig): void;
}

const zeroAuto = (c: ExperimentConfig) => {
  c.hyper.rotation.auto = [false, false, false, false, false, false];
};

export const HYPER_PRESETS: HyperPreset[] = [
  {
    id: 'static',
    label: '01 Static',
    conditions: 'all six angles = 0°, auto rotation off, default order',
    apply: (c) => {
      c.hyper.rotation.angles = [0, 0, 0, 0, 0, 0];
      c.hyper.rotation.order = [...DEFAULT_ORDER];
      zeroAuto(c);
      c.hyper.projectionCycle.enabled = false;
    },
  },
  {
    id: 'single',
    label: '02 Single Plane',
    conditions: 'angles = 0°, auto rotation in SD only (20°/s)',
    apply: (c) => {
      c.hyper.rotation.angles = [0, 0, 0, 0, 0, 0];
      zeroAuto(c);
      c.hyper.rotation.auto[2] = true;
      c.hyper.rotation.speed[2] = 20;
      c.hyper.projectionCycle.enabled = false;
    },
  },
  {
    id: 'compound',
    label: '03 Compound Rotation',
    conditions: 'angles = 0°, auto rotation SR 13°/s + CD 21°/s + RD 8°/s',
    apply: (c) => {
      c.hyper.rotation.angles = [0, 0, 0, 0, 0, 0];
      zeroAuto(c);
      c.hyper.rotation.auto[1] = true;
      c.hyper.rotation.speed[1] = 13;
      c.hyper.rotation.auto[4] = true;
      c.hyper.rotation.speed[4] = 21;
      c.hyper.rotation.auto[5] = true;
      c.hyper.rotation.speed[5] = 8;
      c.hyper.projectionCycle.enabled = false;
    },
  },
  {
    id: 'projection',
    label: '04 Projection Study',
    conditions: 'auto rotation off, current angles kept, projection cycles 4D→3D ortho / persp / 4D→2D / 4D→3D→2D',
    apply: (c) => {
      zeroAuto(c);
      c.hyper.projectionCycle.enabled = true;
    },
  },
  {
    id: 'hidden',
    label: '05 Hidden Dimension',
    conditions: 'colour = hidden dimension (gray), 4D→3D orthographic, D excluded',
    apply: (c) => {
      c.rendering.color = 'hidden';
      c.rendering.palette = 'gray';
      c.hyper.projection.kind = '4d-3d';
      c.hyper.projection.method = 'orthographic';
      c.hyper.projection.drop = 'D';
      c.hyper.projectionCycle.enabled = false;
    },
  },
];

/** Projection states visited by the projection study cycle. */
export const PROJECTION_CYCLE: { kind: '4d-3d' | '4d-2d' | '4d-3d-2d'; method: 'orthographic' | 'perspective' }[] = [
  { kind: '4d-3d', method: 'orthographic' },
  { kind: '4d-3d', method: 'perspective' },
  { kind: '4d-2d', method: 'orthographic' },
  { kind: '4d-3d-2d', method: 'orthographic' },
];
