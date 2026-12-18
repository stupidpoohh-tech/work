import type { ArtificialPattern, InputKind } from '../compare/inputs';
import type { FieldPlane, FieldSource, ShaderMode, ShadowTarget, StudioConfig, SurfaceMaterial, SurfaceMode } from '../state/config';
import type { ChangeScope, Store } from '../state/store';
import type { RecurrenceRelation } from '../shader/recurrenceMath';
import type { CreaseRule } from '../surface/crease';
import type { Control } from './controls';
import { button, checkbox, h, numberControl, section, segmented, selectControl } from './controls';

export interface StudioPanelHooks {
  unitCount(): number;
  lockFieldReference(): void;
  measureDifference(): string;
  exportFieldPNG(): void;
  fullMatrix(): void;
}

const INPUTS: { value: InputKind; label: string }[] = [
  { value: 'A', label: 'A original' },
  { value: 'B', label: 'B shuffle' },
  { value: 'C', label: 'C other text' },
  { value: 'D', label: 'D artificial' },
];

/**
 * Right-panel sections of the Phase 5 studio. Every section declares the
 * modes in which it is used; refresh() shows only those.
 */
export function buildStudioPanel(root: HTMLElement, store: Store, hooks: StudioPanelHooks): { refresh(): void } {
  const controls: Control[] = [];
  const add = <T extends Control>(c: T): T => {
    controls.push(c);
    return c;
  };
  const S = () => store.config.studio;
  const upd = (scope: ChangeScope, fn: (s: StudioConfig) => void) => store.update(scope, (c) => fn(c.studio));
  const shown: { el: HTMLElement; when: (s: StudioConfig) => boolean }[] = [];
  const sec = (title: string, when: (s: StudioConfig) => boolean, ...children: (Node | null)[]) => {
    const el = section(title, ...children);
    shown.push({ el, when });
    root.append(el);
    return el;
  };
  const num = (label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, scope: ChangeScope, title = '') =>
    add(numberControl({ label, min, max, step, get, set: (v) => upd(scope, () => set(v)), title })).el;
  const chk = (label: string, get: () => boolean, set: (v: boolean) => void, scope: ChangeScope) => add(checkbox(label, get, (v) => upd(scope, () => set(v)))).el;
  const sel = <T extends string>(label: string, options: { value: T; label: string }[], get: () => T, set: (v: T) => void, scope: ChangeScope) =>
    add(selectControl<T>({ label, options, get, set: (v) => upd(scope, () => set(v)) })).el;
  const seg = <T extends string>(label: string, options: { value: T; label: string }[], get: () => T, set: (v: T) => void, scope: ChangeScope) =>
    add(segmented<T>({ label, options, get, set: (v) => upd(scope, () => set(v)) })).el;

  // predicates
  const usesDensity = (s: StudioConfig) => {
    if (s.mode === 'sculpture') {
      const sc = store.config.sculpture;
      return sc.mode === 'relief' || (sc.mode === 'subtraction' && sc.subtraction.kind === 'plate');
    }
    if (s.mode === 'shader') return s.shader === 'density' || (s.shader === 'contour' && s.contour.source === 'density');
    if (s.mode === 'surface') return s.surface !== 'crease' && s.surfaceSource === 'density';
    if (s.mode === 'projection') return (s.shadow.target === 'relief' || s.shadow.target === 'perforation') && s.surfaceSource === 'density';
    return false;
  };
  const usesRecurrence = (s: StudioConfig) => {
    if (s.mode === 'shader') return s.shader === 'recurrence' || (s.shader === 'contour' && s.contour.source === 'recurrence');
    if (s.mode === 'surface') return s.surface !== 'crease' && s.surfaceSource === 'recurrence';
    if (s.mode === 'projection') return (s.shadow.target === 'relief' || s.shadow.target === 'perforation') && s.surfaceSource === 'recurrence';
    return false;
  };
  const usesField = (s: StudioConfig) => usesDensity(s) || usesRecurrence(s);
  const surfaceKind = (s: StudioConfig): SurfaceMode | null =>
    s.mode === 'surface' ? s.surface : s.mode === 'projection' && s.shadow.target !== 'geometry' ? s.shadow.target : null;

  // ── input / comparison (all modes) ──
  const diff = h('div', { class: 'hint' });
  const other = h('textarea', { class: 'other', spellcheck: 'false', placeholder: 'C: another text' });
  other.addEventListener('input', () => upd('input', (s) => (s.input.otherText = other.value)));
  controls.push({ el: other, refresh: () => void (other.value !== S().input.otherText && (other.value = S().input.otherText)) });
  sec(
    'Input · comparison',
    () => true,
    sel<InputKind>('main view', INPUTS, () => S().input.primary, (v) => (S().input.primary = v), 'input'),
    chk('split view comparison', () => S().input.compare, (v) => (S().input.compare = v), 'input'),
    sel<InputKind>('second view', INPUTS, () => S().input.secondary, (v) => (S().input.secondary = v), 'input'),
    num('shuffle seed', 0, 9999, 1, () => S().input.shuffleSeed, (v) => (S().input.shuffleSeed = Math.max(0, Math.floor(v))), 'input', 'B: Fisher–Yates with mulberry32(seed); exact character frequencies kept'),
    sel<ArtificialPattern>(
      'D pattern',
      [
        { value: 'periodic', label: 'periodic' },
        { value: 'zimin', label: 'Zimin (ruler)' },
        { value: 'fibonacci', label: 'Fibonacci word' },
        { value: 'single', label: 'single symbol' },
      ],
      () => S().input.artificial.pattern,
      (v) => (S().input.artificial.pattern = v),
      'input',
    ),
    num('D period', 1, 64, 1, () => S().input.artificial.period, (v) => (S().input.artificial.period = Math.max(1, Math.floor(v))), 'input'),
    num('D length', 0, 20000, 1, () => S().input.artificial.length, (v) => (S().input.artificial.length = Math.max(0, Math.floor(v))), 'input', '0 = same length as A'),
    other,
    chk('sync camera', () => S().input.syncCamera, (v) => (S().input.syncCamera = v), 'input'),
    chk('shared normalization basis', () => S().input.syncNormalization, (v) => (S().input.syncNormalization = v), 'input'),
    h('div', { class: 'hint' }, 'shape variables, projection and colour are always shared by both views'),
    h('div', { class: 'row btns' }, button('field difference', () => (diff.textContent = hooks.measureDifference()), 'mean |Δ| of the two normalized fields')),
    diff,
  );

  // ── mode selectors ──
  sec(
    'Shader',
    (s) => s.mode === 'shader',
    seg<ShaderMode>(
      '',
      [
        { value: 'density', label: 'density' },
        { value: 'recurrence', label: 'recurrence' },
        { value: 'contour', label: 'contour' },
      ],
      () => S().shader,
      (v) => (S().shader = v),
      'studio',
    ),
  );
  sec(
    'Surface',
    (s) => s.mode === 'surface',
    seg<SurfaceMode>(
      '',
      [
        { value: 'relief', label: 'relief' },
        { value: 'crease', label: 'crease' },
        { value: 'perforation', label: 'perforation' },
      ],
      () => S().surface,
      (v) => (S().surface = v),
      'studio',
    ),
  );
  const fieldSource = (label: string, get: () => FieldSource, set: (v: FieldSource) => void) =>
    sel<FieldSource>(label, [{ value: 'density', label: 'density field' }, { value: 'recurrence', label: 'recurrence matrix' }], get, set, 'studio');
  const srcSurface = fieldSource('field source', () => S().surfaceSource, (v) => (S().surfaceSource = v));
  const srcContour = fieldSource('contour of', () => S().contour.source, (v) => (S().contour.source = v));
  sec('Field source', (s) => (s.mode === 'surface' && s.surface !== 'crease') || (s.mode === 'projection' && (s.shadow.target === 'relief' || s.shadow.target === 'perforation')), srcSurface);

  // ── density field ──
  sec(
    'Density field',
    usesDensity,
    sel<FieldPlane>('plane', [{ value: 'XY', label: 'XY (front)' }, { value: 'XZ', label: 'XZ (top)' }, { value: 'ZY', label: 'ZY (side)' }], () => S().field.plane, (v) => (S().field.plane = v), 'field'),
    num('kernel radius', 0.002, 0.15, 0.001, () => S().field.radius, (v) => (S().field.radius = Math.max(0.0005, v)), 'field', 'biweight kernel radius h, fraction of the field width'),
    num('strength', 0.05, 10, 0.05, () => S().field.strength, (v) => (S().field.strength = Math.max(0, v)), 'field'),
    num('exposure', -6, 6, 0.1, () => S().field.exposure, (v) => (S().field.exposure = v), 'field', 'stops: v · 2^exposure'),
    num('contrast', 0.1, 4, 0.05, () => S().field.contrast, (v) => (S().field.contrast = Math.max(0, v)), 'field'),
    num('threshold', 0, 1, 0.01, () => S().field.threshold, (v) => (S().field.threshold = Math.min(1, Math.max(0, v))), 'field'),
    seg('scale', [{ value: 'linear', label: 'linear' }, { value: 'log', label: 'log' }], () => S().field.scale, (v) => (S().field.scale = v), 'field'),
    seg('normalize', [{ value: 'auto', label: 'per text (max)' }, { value: 'fixed', label: 'fixed reference' }], () => S().field.normalization, (v) => (S().field.normalization = v), 'field'),
    num('reference', 0.01, 1000, 0.01, () => S().field.reference, (v) => (S().field.reference = Math.max(1e-6, v)), 'field', 'raw density mapped to 1 in fixed mode'),
    h('div', { class: 'row btns' }, button('lock reference', () => hooks.lockFieldReference(), 'fixed reference = current field maximum (share across texts)')),
    sel<string>('resolution', [256, 512, 1024, 2048].map((r) => ({ value: String(r), label: `${r}²` })), () => String(S().field.resolution), (v) => (S().field.resolution = parseInt(v, 10)), 'field'),
    seg('domain', [{ value: 'auto', label: 'auto bounds' }, { value: 'fixed', label: 'fixed' }], () => S().field.bounds, (v) => (S().field.bounds = v), 'field'),
    num('fixed half-size', 1, 500, 1, () => S().field.fixedHalf, (v) => (S().field.fixedHalf = Math.max(0.01, v)), 'field'),
    chk('invert', () => S().field.invert, (v) => (S().field.invert = v), 'field'),
    chk('overlay points', () => S().field.overlayPoints, (v) => (S().field.overlayPoints = v), 'field'),
  );

  // ── recurrence ──
  const n = () => Math.max(1, hooks.unitCount());
  sec(
    'Recurrence matrix',
    usesRecurrence,
    sel<RecurrenceRelation>(
      'relation',
      [
        { value: 'full', label: 'full M(i,j) = [Sᵢ = Sⱼ]' },
        { value: 'previous', label: 'previous occurrence' },
        { value: 'interval', label: 'interval range' },
        { value: 'ngram', label: 'N-gram match' },
      ],
      () => S().recurrence.relation,
      (v) => (S().recurrence.relation = v),
      'field',
    ),
    num('interval min', 1, 1000, 1, () => S().recurrence.intervalMin, (v) => (S().recurrence.intervalMin = Math.max(0, Math.floor(v))), 'field'),
    num('interval max', 1, 5000, 1, () => S().recurrence.intervalMax, (v) => (S().recurrence.intervalMax = Math.max(0, Math.floor(v))), 'field'),
    num('N-gram', 1, 8, 1, () => S().recurrence.ngram, (v) => (S().recurrence.ngram = Math.max(1, Math.min(8, Math.floor(v)))), 'field'),
    num('window i₀', 0, 10000, 1, () => S().recurrence.i0, (v) => (S().recurrence.i0 = Math.max(0, Math.min(n() - 1, Math.floor(v)))), 'field'),
    num('window j₀', 0, 10000, 1, () => S().recurrence.j0, (v) => (S().recurrence.j0 = Math.max(0, Math.min(n() - 1, Math.floor(v)))), 'field'),
    num('window span', 0, 10000, 1, () => S().recurrence.span, (v) => (S().recurrence.span = Math.max(0, Math.floor(v))), 'field', '0 = whole matrix'),
    h('div', { class: 'row btns' }, button('whole matrix', () => hooks.fullMatrix())),
    chk('invert', () => S().field.invert, (v) => (S().field.invert = v), 'field'),
    h('div', { class: 'hint' }, 'evaluated per pixel from the encoding texture; no matrix is stored'),
  );

  // ── contour ──
  sec(
    'Contour',
    (s) => s.mode === 'shader' && s.shader === 'contour',
    srcContour,
    seg('spacing', [{ value: 'count', label: 'count' }, { value: 'interval', label: 'interval' }], () => S().contour.spacing, (v) => (S().contour.spacing = v), 'field'),
    num('count', 1, 64, 1, () => S().contour.count, (v) => (S().contour.count = Math.max(1, Math.floor(v))), 'field'),
    num('interval', 0.005, 0.5, 0.005, () => S().contour.interval, (v) => (S().contour.interval = Math.max(0.001, v)), 'field'),
    num('line width', 0.5, 6, 0.1, () => S().contour.width, (v) => (S().contour.width = Math.max(0.1, v)), 'field', 'screen pixels'),
    num('density threshold', 0, 0.95, 0.01, () => S().contour.threshold, (v) => (S().contour.threshold = Math.min(0.99, Math.max(0, v))), 'field'),
    seg('style', [{ value: 'continuous', label: 'continuous' }, { value: 'discrete', label: 'discrete' }], () => S().contour.style, (v) => (S().contour.style = v), 'field'),
    chk('invert', () => S().field.invert, (v) => (S().field.invert = v), 'field'),
  );

  // ── surfaces ──
  sec(
    'Relief',
    (s) => surfaceKind(s) === 'relief',
    num('height scale', 0, 1, 0.005, () => S().relief.height, (v) => (S().relief.height = v), 'surface', 'z = height · size · progress · h(u,v)'),
    sel<string>('surface resolution', [64, 128, 256, 512, 1024].map((r) => ({ value: String(r), label: `${r}²` })), () => String(S().relief.resolution), (v) => (S().relief.resolution = parseInt(v, 10)), 'surface'),
    chk('invert', () => S().relief.invert, (v) => (S().relief.invert = v), 'surface'),
  );
  sec(
    'Smoothing',
    (s) => {
      const k = surfaceKind(s);
      return k === 'relief' || k === 'perforation';
    },
    num('smoothing σ', 0, 0.05, 0.001, () => S().relief.smoothing, (v) => (S().relief.smoothing = Math.max(0, v)), 'field', 'Gaussian σ as a fraction of the field width'),
  );
  sec(
    'Crease',
    (s) => surfaceKind(s) === 'crease',
    sel<CreaseRule>('rule', [{ value: 'segment', label: 'segment statistics' }, { value: 'recurrence', label: 'recurrence relations' }], () => S().crease.rule, (v) => (S().crease.rule = v), 'surface'),
    num('crease density', 1, 64, 1, () => S().crease.density, (v) => (S().crease.density = Math.max(1, Math.min(64, Math.floor(v)))), 'surface'),
    num('fold angle', 0, 180, 1, () => S().crease.angle, (v) => (S().crease.angle = Math.max(0, Math.min(180, v))), 'surface', 'maximum |θ| in degrees'),
    num('fold direction', -180, 180, 1, () => S().crease.direction, (v) => (S().crease.direction = v), 'surface', 'direction across which the sheet is folded'),
    num('fold scale', 10, 400, 1, () => S().crease.scale, (v) => (S().crease.scale = Math.max(1, v)), 'surface', 'sheet size in world units'),
    sel<string>('surface resolution', [64, 128, 256, 512].map((r) => ({ value: String(r), label: `${r}²` })), () => String(S().crease.resolution), (v) => (S().crease.resolution = parseInt(v, 10)), 'surface'),
    h('div', { class: 'hint' }, 'rigid procedural fold; no collision or stretching check'),
  );
  sec(
    'Perforation',
    (s) => surfaceKind(s) === 'perforation',
    seg('style', [{ value: 'region', label: 'threshold region' }, { value: 'halftone', label: 'hole grid' }], () => S().perforation.style, (v) => (S().perforation.style = v), 'surface'),
    num('threshold', 0, 1, 0.01, () => S().perforation.threshold, (v) => (S().perforation.threshold = v), 'surface'),
    num('hole scale', 0.004, 0.2, 0.001, () => S().perforation.holeScale, (v) => (S().perforation.holeScale = Math.max(0.001, v)), 'surface', 'grid cell, fraction of the sheet'),
    chk('invert', () => S().perforation.invert, (v) => (S().perforation.invert = v), 'surface'),
    num('edge contrast', 0, 1, 0.01, () => S().perforation.edge, (v) => (S().perforation.edge = v), 'surface'),
    num('thickness preview', 0, 0.1, 0.001, () => S().perforation.thickness, (v) => (S().perforation.thickness = Math.max(0, v)), 'surface', 'offset second layer; not a solid'),
    h('div', { class: 'hint' }, 'fragment mask — not a mesh. Real cut geometry is Phase 6.'),
  );
  sec(
    'Light · material',
    (s) => s.mode === 'surface',
    num('light azimuth', -180, 180, 1, () => S().relief.lightAzimuth, (v) => (S().relief.lightAzimuth = v), 'surface'),
    num('light elevation', 2, 90, 1, () => S().relief.lightElevation, (v) => (S().relief.lightElevation = Math.max(1, Math.min(90, v))), 'surface'),
    seg<SurfaceMaterial>('material', [{ value: 'matte', label: 'matte' }, { value: 'satin', label: 'satin' }, { value: 'gloss', label: 'gloss' }], () => S().relief.material, (v) => (S().relief.material = v), 'surface'),
  );

  // ── shadow & projection ──
  sec(
    'Shadow · projection',
    (s) => s.mode === 'projection',
    sel<ShadowTarget>(
      'solid',
      [
        { value: 'geometry', label: 'geometry (cubes at points)' },
        { value: 'relief', label: 'relief surface' },
        { value: 'crease', label: 'creased sheet' },
        { value: 'perforation', label: 'perforated sheet' },
      ],
      () => S().shadow.target,
      (v) => (S().shadow.target = v),
      'studio',
    ),
    num('cube size', 0.2, 10, 0.1, () => S().shadow.cube, (v) => (S().shadow.cube = Math.max(0.05, v)), 'shadow', '% of the bounding radius'),
    seg('light', [{ value: 'directional', label: 'directional' }, { value: 'point', label: 'point' }], () => S().shadow.light, (v) => (S().shadow.light = v), 'shadow'),
    num('azimuth', -180, 180, 1, () => S().shadow.azimuth, (v) => (S().shadow.azimuth = v), 'shadow'),
    num('elevation', 1, 90, 1, () => S().shadow.elevation, (v) => (S().shadow.elevation = v), 'shadow'),
    num('distance', 1.1, 10, 0.05, () => S().shadow.distance, (v) => (S().shadow.distance = v), 'shadow', 'in bounding radii'),
    seg('plane', [{ value: 'floor', label: 'floor' }, { value: 'back', label: 'back' }, { value: 'side', label: 'side' }, { value: 'all', label: 'all' }], () => S().shadow.plane, (v) => (S().shadow.plane = v), 'shadow'),
    num('shadow contrast', 0, 1, 0.01, () => S().shadow.contrast, (v) => (S().shadow.contrast = v), 'shadow'),
    sel<string>('shadow map', [512, 1024, 2048, 4096].map((r) => ({ value: String(r), label: `${r}²` })), () => String(S().shadow.mapSize), (v) => (S().shadow.mapSize = parseInt(v, 10)), 'shadow'),
    chk('shadow only', () => S().shadow.shadowOnly, (v) => (S().shadow.shadowOnly = v), 'shadow'),
    h('div', { class: 'hint' }, 'the light is set here only; the camera never moves it'),
  );

  sec('Field export', usesField, h('div', { class: 'row btns' }, button('field PNG', () => hooks.exportFieldPNG(), 'normalized field at its own resolution')));

  const refresh = () => {
    const s = S();
    for (const x of shown) x.el.style.display = x.when(s) ? '' : 'none';
    for (const c of controls) c.refresh();
  };
  refresh();
  return { refresh };
}
