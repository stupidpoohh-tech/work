import type { ExperimentConfig, SculptMaterial, SculptMode, SculptObservation, SculptureConfig } from '../state/config';
import type { ChangeScope, Store } from '../state/store';
import type { DensityWeight } from '../sculpture/volume';
import type { SplitMode } from '../sculpture/segments';
import type { StrataMethod } from '../sculpture/strata';
import type { CreaseRule } from '../surface/crease';
import type { ValidationItem } from '../sculpture/exportMesh';
import type { Control } from './controls';
import { button, checkbox, h, numberControl, section, segmented, selectControl } from './controls';

export interface SculpturePanelHooks {
  lockReference(): void;
  exportSTL(force: boolean): void;
  exportGLB(force: boolean): void;
  saveSections(): void;
  validation(): ValidationItem[] | null;
}

export const SCULPT_MODES: { value: SculptMode; label: string }[] = [
  { value: 'voxel', label: 'voxel' },
  { value: 'isosurface', label: 'isosurface' },
  { value: 'strata', label: 'strata' },
  { value: 'subtraction', label: 'subtraction' },
  { value: 'relief', label: 'relief geo' },
  { value: 'crease', label: 'crease geo' },
];

/** Right-panel sections of the Phase 6 sculpture studio (only the parameters the current build uses). */
export function buildSculpturePanel(root: HTMLElement, store: Store, hooks: SculpturePanelHooks): { refresh(): void; setValidation(): void } {
  const controls: Control[] = [];
  const add = <T extends Control>(c: T): T => {
    controls.push(c);
    return c;
  };
  const C = () => store.config;
  const P = () => store.config.sculpture;
  const upd = (scope: ChangeScope, fn: (c: ExperimentConfig) => void) => store.update(scope, fn);
  const shown: { el: HTMLElement; when: (s: SculptureConfig) => boolean }[] = [];
  const sec = (title: string, when: (s: SculptureConfig) => boolean, ...children: (Node | null)[]) => {
    const el = section(title, ...children);
    shown.push({ el, when });
    root.append(el);
    return el;
  };
  const num = (label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, scope: ChangeScope = 'sculpt', title = '') =>
    add(numberControl({ label, min, max, step, get, set: (v) => upd(scope, () => set(v)), title })).el;
  const chk = (label: string, get: () => boolean, set: (v: boolean) => void, scope: ChangeScope = 'sculpt') => add(checkbox(label, get, (v) => upd(scope, () => set(v)))).el;
  const sel = <T extends string>(label: string, options: { value: T; label: string }[], get: () => T, set: (v: T) => void, scope: ChangeScope = 'sculpt') =>
    add(selectControl<T>({ label, options, get, set: (v) => upd(scope, () => set(v)) })).el;
  const seg = <T extends string>(label: string, options: { value: T; label: string }[], get: () => T, set: (v: T) => void, scope: ChangeScope = 'sculpt') =>
    add(segmented<T>({ label, options, get, set: (v) => upd(scope, () => set(v)) })).el;
  const res = (vals: number[]) => vals.map((r) => ({ value: String(r), label: String(r) }));

  const usesVolume = (s: SculptureConfig) => s.mode === 'voxel' || s.mode === 'isosurface' || (s.mode === 'subtraction' && s.subtraction.kind === 'volume');

  const modeSel = add(segmented<SculptMode>({ label: '', options: SCULPT_MODES, get: () => P().mode, set: (v) => upd('sculpt', (c) => (c.sculpture.mode = v)) }));
  modeSel.el.classList.add('wrap');
  const obsSel = add(
    segmented<SculptObservation>({
      label: '',
      options: [
        { value: 'exterior', label: 'exterior' },
        { value: 'interior', label: 'interior' },
        { value: 'section', label: 'section' },
        { value: 'exploded', label: 'exploded' },
        { value: 'shadow', label: 'shadow' },
        { value: 'inspect', label: 'inspect' },
      ],
      get: () => P().observation,
      set: (v) => upd('sculptView', (c) => (c.sculpture.observation = v)),
    }),
  );
  obsSel.el.classList.add('wrap');
  sec('Sculpture', () => true, modeSel.el, h('h3', {}, 'observation'), obsSel.el);

  sec(
    'Volume field',
    usesVolume,
    sel('resolution', res([32, 48, 64, 72, 96, 128, 160]), () => String(P().volume.resolution), (v) => (P().volume.resolution = parseInt(v, 10))),
    sel('preview', res([16, 24, 32, 40, 48]), () => String(P().preview), (v) => (P().preview = parseInt(v, 10))),
    num('kernel radius', 0.01, 0.25, 0.005, () => P().volume.radius, (v) => (P().volume.radius = Math.max(0.002, v)), 'sculpt', 'fraction of the longest side of the data bounds'),
    num('strength', 0.1, 5, 0.05, () => P().volume.strength, (v) => (P().volume.strength = Math.max(0, v))),
    num('axis scale X', 0, 3, 0.05, () => P().volume.axisScale[0], (v) => (P().volume.axisScale[0] = v)),
    num('axis scale Y', 0, 3, 0.05, () => P().volume.axisScale[1], (v) => (P().volume.axisScale[1] = v)),
    num('axis scale Z', 0, 3, 0.05, () => P().volume.axisScale[2], (v) => (P().volume.axisScale[2] = v)),
    sel<DensityWeight>(
      'density weight',
      [
        { value: 'uniform', label: 'uniform (1)' },
        { value: 'S', label: 'S / S max' },
        { value: 'C', label: 'C / C max' },
        { value: 'R', label: 'R / R max' },
        { value: 'D', label: 'D / D max' },
        { value: 'index', label: 'index / (n−1)' },
      ],
      () => P().volume.weight,
      (v) => (P().volume.weight = v),
    ),
    seg('normalize', [{ value: 'auto', label: 'per text (max)' }, { value: 'fixed', label: 'fixed reference' }], () => P().volume.normalization, (v) => (P().volume.normalization = v)),
    num('reference', 0.01, 1000, 0.01, () => P().volume.reference, (v) => (P().volume.reference = Math.max(1e-6, v))),
    h('div', { class: 'row btns' }, button('lock reference', () => hooks.lockReference(), 'fixed reference = current raw maximum (shared across texts)')),
  );
  sec(
    'Voxel',
    (s) => s.mode === 'voxel',
    num('occupancy threshold', 0, 1, 0.005, () => P().voxel.threshold, (v) => (P().voxel.threshold = v)),
    chk('invert occupancy', () => P().voxel.invert, (v) => (P().voxel.invert = v)),
    seg('fill', [{ value: 'solid', label: 'solid volume' }, { value: 'shell', label: 'surface only' }], () => P().voxel.fill, (v) => (P().voxel.fill = v)),
    sel(
      'view',
      [
        { value: 'all', label: 'all voxels' },
        { value: 'exterior', label: 'exterior voxels' },
        { value: 'interior', label: 'interior voxels' },
        { value: 'half', label: 'half cut' },
        { value: 'layers', label: 'layer separation' },
      ],
      () => P().voxel.view,
      (v) => (P().voxel.view = v as SculptureConfig['voxel']['view']),
      'sculptView',
    ),
    num('voxel size', 0.1, 1, 0.01, () => P().voxel.size, (v) => (P().voxel.size = Math.min(1, Math.max(0.05, v))), 'sculptView', 'display only; the exported mesh uses full voxels'),
  );
  sec(
    'Isosurface',
    (s) => s.mode === 'isosurface',
    num('isovalue', 0.005, 1, 0.005, () => P().iso.isovalue, (v) => (P().iso.isovalue = Math.max(0.0005, v))),
    num('smoothing iterations', 0, 12, 1, () => P().iso.smoothing, (v) => (P().iso.smoothing = Math.max(0, Math.floor(v))), 'sculpt', 'Taubin λ|μ (volume preserving)'),
    num('simplification', 0, 4, 0.5, () => P().iso.simplify, (v) => (P().iso.simplify = Math.max(0, v)), 'sculpt', 'vertex clustering, cluster = (1 + value) cells'),
    seg('normals', [{ value: 'smooth', label: 'smooth' }, { value: 'flat', label: 'flat' }, { value: 'gradient', label: 'field gradient' }], () => P().iso.normals, (v) => (P().iso.normals = v)),
  );
  sec(
    'Stratification',
    (s) => s.mode === 'strata',
    seg<SplitMode>('split', [{ value: 'chars', label: 'characters' }, { value: 'sentences', label: 'sentences' }, { value: 'paragraphs', label: 'paragraphs' }], () => P().strata.split, (v) => (P().strata.split = v)),
    num('segment length', 5, 2000, 1, () => P().strata.segmentLength, (v) => (P().strata.segmentLength = Math.max(1, Math.floor(v))), 'sculpt', 'characters per layer (character split)'),
    sel<StrataMethod>(
      'section from',
      [
        { value: 'density', label: '2D density field' },
        { value: 'recurrence', label: 'recurrence matrix' },
        { value: 'contour', label: 'contour bands' },
        { value: 'perforation', label: 'perforation pattern' },
        { value: 'profile', label: 'height array (S profile)' },
      ],
      () => P().strata.method,
      (v) => (P().strata.method = v),
    ),
    num('threshold', 0, 1, 0.005, () => P().strata.threshold, (v) => (P().strata.threshold = v)),
    num('kernel radius', 0.005, 0.2, 0.005, () => P().strata.radius, (v) => (P().strata.radius = Math.max(0.002, v))),
    sel('section resolution', res([48, 64, 96, 128, 192, 256]), () => String(P().strata.resolution), (v) => (P().strata.resolution = parseInt(v, 10))),
    num('layer scale', 10, 400, 1, () => P().strata.scale, (v) => (P().strata.scale = Math.max(1, v)), 'sculpt', 'layer width (world units)'),
    num('layer thickness', 0.002, 0.2, 0.001, () => P().strata.thickness, (v) => (P().strata.thickness = Math.max(0.0005, v)), 'sculpt', 'fraction of the layer width'),
    num('layer spacing', 0, 0.2, 0.001, () => P().strata.spacing, (v) => (P().strata.spacing = Math.max(0, v))),
    num('layer rotation', -45, 45, 0.5, () => P().strata.rotation, (v) => (P().strata.rotation = v), 'sculpt', 'degrees per layer'),
    chk('interpolate (continuous surface)', () => P().strata.loft, (v) => (P().strata.loft = v)),
    sel(
      'view',
      [
        { value: 'stack', label: 'whole stack' },
        { value: 'separated', label: 'layers side by side' },
        { value: 'single', label: 'single section' },
        { value: 'exploded', label: 'exploded' },
      ],
      () => P().strata.view,
      (v) => (P().strata.view = v as SculptureConfig['strata']['view']),
    ),
    num('section index', 0, 511, 1, () => P().strata.single, (v) => (P().strata.single = Math.max(0, Math.floor(v)))),
    num('explode factor', 1, 10, 0.1, () => P().strata.explode, (v) => (P().strata.explode = Math.max(1, v))),
  );
  sec(
    'Material subtraction',
    (s) => s.mode === 'subtraction',
    seg('object', [{ value: 'plate', label: 'A perforated plate' }, { value: 'volume', label: 'B subtracted volume' }], () => P().subtraction.kind, (v) => (P().subtraction.kind = v)),
    seg('rule', [{ value: 'subtractive', label: 'subtractive' }, { value: 'additive', label: 'additive' }], () => P().subtraction.mode, (v) => (P().subtraction.mode = v)),
    seg('style', [{ value: 'region', label: 'threshold region' }, { value: 'holes', label: 'hole grid' }], () => P().subtraction.style, (v) => (P().subtraction.style = v)),
    num('removal threshold', 0, 1, 0.005, () => P().subtraction.threshold, (v) => (P().subtraction.threshold = v)),
    num('hole size', 0.01, 0.25, 0.002, () => P().subtraction.holeSize, (v) => (P().subtraction.holeSize = Math.max(0.004, v)), 'sculpt', 'hole grid cell, fraction of the plate'),
    num('material thickness', 0.005, 0.3, 0.001, () => P().subtraction.thickness, (v) => (P().subtraction.thickness = Math.max(0.001, v)), 'sculpt', 'fraction of the plate size'),
    num('cutting depth', 0.05, 1, 0.01, () => P().subtraction.depth, (v) => (P().subtraction.depth = Math.min(1, Math.max(0.01, v))), 'sculpt', '1 = through; < 1 = blind holes / removal from the top face'),
    chk('invert', () => P().subtraction.invert, (v) => (P().subtraction.invert = v)),
    num('minimum wall', 0, 0.1, 0.001, () => P().subtraction.minWall, (v) => (P().subtraction.minWall = Math.max(0, v)), 'sculpt', 'fraction of the object size; also used by validation'),
    chk('enforce minimum wall (plate)', () => P().subtraction.enforceWall, (v) => (P().subtraction.enforceWall = v)),
    sel('plate resolution', res([128, 192, 256, 384, 512]), () => String(P().subtraction.resolution), (v) => (P().subtraction.resolution = parseInt(v, 10))),
    h('div', { class: 'hint' }, 'plate: Phase 5 density field (plane, kernel, tone, smoothing). volume: the Phase 6 volume field. additive = data becomes material; subtractive = data removes material.'),
  );
  sec(
    'Relief geometry',
    (s) => s.mode === 'relief',
    num('height scale', 0, 1, 0.005, () => C().studio.relief.height, (v) => (C().studio.relief.height = v)),
    num('surface thickness', 0, 0.2, 0.001, () => P().surface.thickness, (v) => (P().surface.thickness = Math.max(0, v)), 'sculpt', 'fraction of the size; 0 = open sheet'),
    sel('surface resolution', res([32, 64, 96, 128, 160, 256, 384]), () => String(P().surface.resolution), (v) => (P().surface.resolution = parseInt(v, 10))),
    num('smoothing σ', 0, 0.05, 0.001, () => C().studio.relief.smoothing, (v) => (C().studio.relief.smoothing = Math.max(0, v))),
    chk('invert', () => C().studio.relief.invert, (v) => (C().studio.relief.invert = v)),
    h('div', { class: 'hint' }, 'same field and formula as the Phase 5 relief shader (density settings in Shader › Density)'),
  );
  sec(
    'Crease geometry',
    (s) => s.mode === 'crease',
    sel<CreaseRule>('rule', [{ value: 'segment', label: 'segment statistics' }, { value: 'recurrence', label: 'recurrence relations' }], () => C().studio.crease.rule, (v) => (C().studio.crease.rule = v)),
    num('crease density', 1, 64, 1, () => C().studio.crease.density, (v) => (C().studio.crease.density = Math.max(1, Math.min(64, Math.floor(v))))),
    num('fold angle', 0, 180, 1, () => C().studio.crease.angle, (v) => (C().studio.crease.angle = v)),
    num('fold direction', -180, 180, 1, () => C().studio.crease.direction, (v) => (C().studio.crease.direction = v)),
    num('sheet size', 10, 400, 1, () => C().studio.crease.scale, (v) => (C().studio.crease.scale = Math.max(1, v))),
    num('surface thickness', 0, 0.1, 0.001, () => P().surface.thickness, (v) => (P().surface.thickness = Math.max(0, v))),
    h('div', { class: 'hint' }, 'procedural rigid fold; self-intersection and paper feasibility are not checked'),
  );
  sec(
    'Cross-section',
    (s) => s.observation === 'section' || s.observation === 'interior' || s.timeline.process === 'section',
    seg('axis', [{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }, { value: 'z', label: 'Z' }], () => P().section.axis, (v) => (P().section.axis = v), 'sculptView'),
    num('plane position', -1, 1, 0.005, () => P().section.position, (v) => (P().section.position = v), 'sculptView', '−1 … 1 across the bounding box along the plane normal'),
    num('plane rotation', -90, 90, 0.5, () => P().section.tilt, (v) => (P().section.tilt = v), 'sculptView'),
    num('slice thickness', 0, 1, 0.005, () => P().section.thickness, (v) => (P().section.thickness = Math.max(0, v)), 'sculptView', '0 = half cut; > 0 = keep a slab (fraction of the extent)'),
    num('section count', 1, 32, 1, () => P().section.count, (v) => (P().section.count = Math.max(1, Math.floor(v))), 'sculptView'),
    num('section spacing', 0.01, 0.5, 0.005, () => P().section.spacing, (v) => (P().section.spacing = v), 'sculptView'),
    chk('visual clipping', () => P().section.clip, (v) => (P().section.clip = v), 'sculptView'),
    h('div', { class: 'row btns' }, button('save sections PNG', () => hooks.saveSections())),
    h('div', { class: 'hint' }, 'lines and the 2D panel are geometric sections (mesh ∩ plane); clipping only hides fragments'),
  );
  sec(
    'Material · light',
    () => true,
    sel<SculptMaterial>(
      'material',
      [
        { value: 'matte', label: 'matte white' },
        { value: 'black', label: 'black' },
        { value: 'ceramic', label: 'ceramic' },
        { value: 'metal', label: 'brushed metal' },
        { value: 'glass', label: 'transparent glass' },
        { value: 'wireframe', label: 'wireframe' },
        { value: 'normal', label: 'surface normal' },
      ],
      () => P().render.material,
      (v) => (P().render.material = v),
      'sculptRender',
    ),
    num('light azimuth', -180, 180, 1, () => P().render.azimuth, (v) => (P().render.azimuth = v), 'sculptRender'),
    num('light elevation', 1, 90, 1, () => P().render.elevation, (v) => (P().render.elevation = v), 'sculptRender'),
    num('light intensity', 0, 8, 0.05, () => P().render.intensity, (v) => (P().render.intensity = Math.max(0, v)), 'sculptRender'),
    chk('shadows', () => P().render.shadows, (v) => (P().render.shadows = v), 'sculptRender'),
    seg('background', [{ value: 'black', label: 'black' }, { value: 'grey', label: 'grey' }, { value: 'white', label: 'white' }], () => P().render.background, (v) => (P().render.background = v), 'sculptRender'),
  );
  sec(
    'Comparison',
    () => true,
    sel<'same' | SculptMode>('second view', [{ value: 'same', label: 'same sculpture mode' }, ...SCULPT_MODES], () => P().compare.mode, (v) => (P().compare.mode = v)),
    seg('second input', [{ value: 'secondary', label: 'comparison input' }, { value: 'primary', label: 'same text' }], () => P().compare.input, (v) => (P().compare.input = v)),
    h('div', { class: 'hint' }, 'enable “split view comparison” above. Normalization basis and spatial scale follow “shared normalization basis”; thresholds, resolution, light and material are shared.'),
  );
  const valList = h('div', { class: 'validation' });
  let armed = '';
  const exp = (kind: 'stl' | 'glb') => {
    const v = hooks.validation();
    const errors = v ? v.filter((x) => x.level === 'error').length : 0;
    const force = armed === kind;
    if (errors && !force) {
      armed = kind;
      setValidation(`${errors} validation error${errors > 1 ? 's' : ''} — press ${kind.toUpperCase()} again to export anyway`);
      return;
    }
    armed = '';
    if (kind === 'stl') hooks.exportSTL(force);
    else hooks.exportGLB(force);
  };
  sec(
    'Export · validation',
    () => true,
    h('div', { class: 'row btns' }, button('STL', () => exp('stl'), 'binary STL of the displayed mesh'), button('GLB', () => exp('glb'), 'binary glTF of the displayed mesh')),
    valList,
    h('div', { class: 'hint' }, 'a valid STL is not a guarantee of printability: material, process, size, overhangs and supports are not evaluated'),
  );
  const setValidation = (note = '') => {
    const v = hooks.validation();
    valList.replaceChildren();
    if (note) valList.append(h('div', { class: 'val warn' }, note));
    if (!v) {
      valList.append(h('div', { class: 'hint' }, 'no mesh yet'));
      return;
    }
    for (const it of v) {
      const mark = it.level === 'ok' ? '✓' : it.level === 'warn' ? '!' : '✗';
      valList.append(h('div', { class: `val ${it.level}` }, `${mark} ${it.check}: ${it.detail}${it.fix ? ` → ${it.fix}` : ''}`));
    }
  };
  const refresh = () => {
    const s = P();
    for (const x of shown) x.el.style.display = x.when(s) ? '' : 'none';
    for (const c of controls) c.refresh();
  };
  refresh();
  return { refresh, setValidation: () => setValidation() };
}
