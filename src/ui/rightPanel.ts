import type { EncodingField } from '../encoding/types';
import { LAYOUTS, LAYOUT_IDS, resolveWidth } from '../mapping/layouts';
import type { Basis, LayoutId, NormalizationMode, Source } from '../mapping/types';
import type { ColorMode, Palette, ProjectionMode, RenderMode } from '../state/config';
import type { Store } from '../state/store';
import type { ViewPreset } from '../projection/observer';
import type { Control } from './controls';
import { button, checkbox, h, numberControl, section, segmented, selectControl } from './controls';

export interface RightPanelHooks {
  unitCount(): number;
  setView(v: ViewPreset): void;
  resetCamera(): void;
  fit(): void;
  setAxes(v: boolean): void;
  axesVisible(): boolean;
  saveExperiment(includeText: boolean): void;
  loadExperiment(): void;
  exportPNG(): void;
  normPlotCanvas: HTMLCanvasElement;
  normPlotField: { value: EncodingField };
  redrawNormPlot(): void;
  normPlotInfo: HTMLElement;
}

const FIELD_OPTS: { value: EncodingField; label: string }[] = [
  { value: 'index', label: 'index' },
  { value: 'S', label: 'S' },
  { value: 'C', label: 'C' },
  { value: 'R', label: 'R' },
  { value: 'D', label: 'D' },
];
const SOURCE_OPTS: { value: Source; label: string }[] = [{ value: 'none', label: '—' }, ...FIELD_OPTS];
const LAYOUT_OPTS = LAYOUT_IDS.map((id) => ({ value: id, label: LAYOUTS[id].label }));
const BASIS_OPTS: { value: Basis; label: string }[] = [
  { value: 'index', label: 'index only' },
  { value: 'encoded', label: 'S·C·R·D' },
];

/**
 * Builds the Phase 1–3 sections into `roots.transform` and the sections
 * shared by both lab modes (rendering, observation, experiment) into `roots.common`.
 */
export function buildRightPanel(roots: { transform: HTMLElement; common: HTMLElement }, store: Store, hooks: RightPanelHooks): () => void {
  const root = roots.transform;
  const controls: Control[] = [];
  const add = <T extends Control>(c: T): T => {
    controls.push(c);
    return c;
  };
  const cfg = () => store.config;
  const tr = () => store.config.transformation;
  const mp = () => store.config.mapping;

  // ── Structures ────────────────────────────────────────────────
  const fromLayout = add(selectControl<LayoutId>({ label: 'from', options: LAYOUT_OPTS, get: () => tr().from.layout, set: (v) => store.update('structure', (c) => (c.transformation.from.layout = v)) }));
  const fromBasis = add(segmented<Basis>({ label: '', options: BASIS_OPTS, get: () => tr().from.basis, set: (v) => store.update('structure', (c) => (c.transformation.from.basis = v)) }));
  const toLayout = add(selectControl<LayoutId>({ label: 'to', options: LAYOUT_OPTS, get: () => tr().to.layout, set: (v) => store.update('structure', (c) => (c.transformation.to.layout = v)) }));
  const toBasis = add(segmented<Basis>({ label: '', options: BASIS_OPTS, get: () => tr().to.basis, set: (v) => store.update('structure', (c) => (c.transformation.to.basis = v)) }));
  const ruleFrom = h('div', { class: 'rule' });
  const ruleTo = h('div', { class: 'rule' });
  const swap = button('swap from ⇄ to', () => {
    store.update('structure', (c) => {
      const f = c.transformation.from;
      c.transformation.from = c.transformation.to;
      c.transformation.to = f;
      c.transformation.t = 1 - c.transformation.t;
    });
    refresh();
  });
  const sameLayout = button('compare basis', () => {
    // Same layout on both ends: index-only ⇄ encoded.
    store.update('structure', (c) => {
      c.transformation.from = { layout: c.transformation.to.layout, basis: 'index' };
      c.transformation.to = { layout: c.transformation.to.layout, basis: 'encoded' };
    });
    refresh();
  }, 'Set from = target layout (index only), to = target layout (S·C·R·D)');

  root.append(
    section(
      'Structure',
      fromLayout.el,
      fromBasis.el,
      ruleFrom,
      toLayout.el,
      toBasis.el,
      ruleTo,
      h('div', { class: 'row btns' }, swap, sameLayout),
    ),
  );

  // ── Spatial mapping ───────────────────────────────────────────
  const m = (scope: 'mapping') => (fn: (v: number) => void) => (v: number) => store.update(scope, () => fn(v));
  const setM = m('mapping');
  const widthNote = () => {
    const n = hooks.unitCount();
    const show = (l: LayoutId) => (LAYOUTS[l].usesWidth ? String(resolveWidth(l, mp().width, n)) : '–');
    const a = show(tr().from.layout);
    const b = show(tr().to.layout);
    if (mp().width >= 1 && a !== '–' && b !== '–') return '';
    return a === b ? `→ ${a}` : `→ ${a}/${b}`;
  };
  root.append(
    section(
      'Spatial mapping',
      add(numberControl({ label: 'width', min: 0, max: 400, step: 1, get: () => mp().width, set: setM((v) => (mp().width = Math.max(0, Math.round(v)))), note: widthNote, title: 'Units per row / ring / turn / layer side. 0 = auto from unit count.' })).el,
      add(numberControl({ label: 'spacing', min: 0, max: 10, step: 0.01, get: () => mp().spacing, set: setM((v) => (mp().spacing = v)) })).el,
      add(numberControl({ label: 'radius', min: 0, max: 200, step: 0.1, get: () => mp().radius, set: setM((v) => (mp().radius = v)) })).el,
      add(numberControl({ label: 'rotation°', min: -180, max: 180, step: 0.1, get: () => mp().rotation, set: setM((v) => (mp().rotation = v)) })).el,
      add(numberControl({ label: 'twist°', min: -45, max: 45, step: 0.01, get: () => mp().twist, set: setM((v) => (mp().twist = v)), title: 'Additional rotation per ring / layer (polar, cylindrical, cubic).' })).el,
      add(numberControl({ label: 'amplitude', min: 0, max: 200, step: 0.1, get: () => mp().amplitude, set: setM((v) => (mp().amplitude = v)), title: 'Displacement for normalized x/y/z/radial channels.' })).el,
      add(numberControl({ label: 'scale x', min: -4, max: 4, step: 0.01, get: () => mp().scale[0], set: setM((v) => (mp().scale[0] = v)) })).el,
      add(numberControl({ label: 'scale y', min: -4, max: 4, step: 0.01, get: () => mp().scale[1], set: setM((v) => (mp().scale[1] = v)) })).el,
      add(numberControl({ label: 'scale z', min: -4, max: 4, step: 0.01, get: () => mp().scale[2], set: setM((v) => (mp().scale[2] = v)) })).el,
    ),
  );

  // ── Encoding → axes ───────────────────────────────────────────
  const bind = (key: 'x' | 'y' | 'z' | 'radial', label: string) =>
    add(selectControl<Source>({ label, options: SOURCE_OPTS, get: () => mp().bindings[key], set: (v) => store.update('mapping', () => (mp().bindings[key] = v)) }));
  root.append(
    section(
      'Encoding → axes',
      h('div', { class: 'hint' }, 'applies to structures with basis S·C·R·D'),
      add(selectControl<EncodingField>({ label: 'order', options: FIELD_OPTS, get: () => mp().bindings.order, set: (v) => store.update('mapping', () => (mp().bindings.order = v)) })).el,
      bind('x', 'x +').el,
      bind('y', 'y +').el,
      bind('z', 'z +').el,
      bind('radial', 'radial +').el,
    ),
  );

  // ── Normalization ─────────────────────────────────────────────
  const plotField = add(
    selectControl<EncodingField>({
      label: 'inspect',
      options: FIELD_OPTS,
      get: () => hooks.normPlotField.value,
      set: (v) => {
        hooks.normPlotField.value = v;
        hooks.redrawNormPlot();
      },
    }),
  );
  root.append(
    section(
      'Normalization',
      add(segmented<NormalizationMode>({ label: 'mode', options: [{ value: 'linear', label: 'linear' }, { value: 'log', label: 'log' }, { value: 'fixed', label: 'fixed' }], get: () => mp().normalization, set: (v) => store.update('mapping', () => (mp().normalization = v)) })).el,
      add(numberControl({ label: 'fixed ref', min: 1, max: 2000, step: 1, get: () => mp().fixedRef, set: setM((v) => (mp().fixedRef = v > 0 ? v : 1)), title: 'fixed: value / ref (independent of text length)' })).el,
      plotField.el,
      hooks.normPlotCanvas,
      hooks.normPlotInfo,
    ),
  );

  // ── Rendering ─────────────────────────────────────────────────
  const rd = () => cfg().rendering;
  const common = roots.common;
  common.append(
    section(
      'Rendering',
      add(segmented<RenderMode>({ label: '', options: [{ value: 'points', label: 'point' }, { value: 'sequential', label: 'sequence' }, { value: 'recurrence', label: 'recurrence' }, { value: 'combined', label: 'combined' }], get: () => rd().mode, set: (v) => store.update('rendering', () => (rd().mode = v)) })).el,
      add(numberControl({ label: 'point size', min: 0.5, max: 12, step: 0.1, get: () => rd().pointSize, set: (v) => store.update('rendering', () => (rd().pointSize = Math.max(0.1, v))) })).el,
      add(numberControl({ label: 'point α', min: 0.02, max: 1, step: 0.01, get: () => rd().pointOpacity, set: (v) => store.update('rendering', () => (rd().pointOpacity = v)) })).el,
      add(numberControl({ label: 'line α', min: 0.01, max: 1, step: 0.01, get: () => rd().lineOpacity, set: (v) => store.update('rendering', () => (rd().lineOpacity = v)) })).el,
      add(selectControl<ColorMode>({
        label: 'colour',
        options: [
          { value: 'mono', label: 'monochrome' },
          { value: 'sequence', label: 'sequence position' },
          { value: 'S', label: 'S value' },
          { value: 'C', label: 'C value' },
          { value: 'R', label: 'R value' },
          { value: 'D', label: 'D value' },
          { value: 'hidden', label: 'hidden dimension (4D)' },
        ],
        get: () => rd().color,
        set: (v) => store.update('rendering', () => (rd().color = v)),
      })).el,
      add(segmented<Palette>({ label: 'palette', options: [{ value: 'gray', label: 'gray' }, { value: 'ramp', label: 'ramp' }], get: () => rd().palette, set: (v) => store.update('rendering', () => (rd().palette = v)) })).el,
    ),
  );

  // ── Observation ───────────────────────────────────────────────
  common.append(
    section(
      'Observation',
      add(segmented<ProjectionMode>({ label: '', options: [{ value: 'perspective', label: 'perspective' }, { value: 'orthographic', label: 'orthographic' }], get: () => cfg().observation.projection, set: (v) => store.update('observation', () => (cfg().observation.projection = v)) })).el,
      h(
        'div',
        { class: 'row btns' },
        button('front', () => hooks.setView('front'), 'look along −Z (XY plane)'),
        button('side', () => hooks.setView('side'), 'look along −X (ZY plane)'),
        button('top', () => hooks.setView('top'), 'look along −Y (XZ plane)'),
        button('iso', () => hooks.setView('iso')),
        button('reset', () => hooks.resetCamera(), 'fit and face front'),
        button('fit', () => hooks.fit(), 'frame the sculpture, keep direction'),
      ),
      add(checkbox('auto fit on structure change', () => cfg().observation.autoFit, (v) => store.update('observation', () => (cfg().observation.autoFit = v)))).el,
      add(checkbox('reference axes', hooks.axesVisible, hooks.setAxes)).el,
      h('div', { class: 'hint' }, 'drag rotate · wheel zoom · right-drag pan · click point select'),
    ),
  );

  // ── Experiment ────────────────────────────────────────────────
  let includeText = true;
  common.append(
    section(
      'Experiment',
      add(checkbox('include text in file', () => includeText, (v) => (includeText = v))).el,
      h(
        'div',
        { class: 'row btns' },
        button('save .json', () => hooks.saveExperiment(includeText)),
        button('load .json', () => hooks.loadExperiment()),
        button('png', () => hooks.exportPNG()),
      ),
    ),
  );

  const refresh = () => {
    for (const c of controls) c.refresh();
    ruleFrom.textContent = LAYOUTS[tr().from.layout].rule;
    ruleTo.textContent = LAYOUTS[tr().to.layout].rule;
  };
  store.subscribe((scopes) => {
    if (scopes.has('structure') || scopes.has('text') || scopes.has('encoding') || scopes.has('all')) {
      ruleFrom.textContent = LAYOUTS[tr().from.layout].rule;
      ruleTo.textContent = LAYOUTS[tr().to.layout].rule;
      for (const c of controls) c.refresh();
    }
  });
  refresh();
  return refresh;
}
