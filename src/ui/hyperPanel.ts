import { AXES, DEFAULT_ORDER, PLANES } from '../hyper/axes';
import type { AxisId, PlaneId } from '../hyper/axes';
import type { Center4, Normalization4 } from '../hyper/normalize4';
import type { ProjectionKind, ProjectionMethod4 } from '../hyper/project4';
import { HYPER_PRESETS } from '../hyper/presets';
import type { ChangeScope, Store } from '../state/store';
import type { Control } from './controls';
import { button, checkbox, h, numberControl, section, segmented, selectControl } from './controls';

export interface HyperPanelHooks {
  lockReference(): void;
  referenceInfo(): string;
}

const AXIS_OPTS = AXES.map((a) => ({ value: a, label: a }));

/** Right-panel sections of the Phase 4 (4D projection) mode. */
export function buildHyperPanel(root: HTMLElement, store: Store, hooks: HyperPanelHooks): { refresh(): void; syncAngles(): void } {
  const controls: Control[] = [];
  const add = <T extends Control>(c: T): T => {
    controls.push(c);
    return c;
  };
  const H = () => store.config.hyper;
  const upd = (scope: ChangeScope, fn: () => void) => store.update(scope, fn);

  // ── Presets ─────────────────────────────────────────────────
  const presetInfo = h('div', { class: 'hint' }, 'presets are sets of conditions; other settings are kept');
  const presetBtns = HYPER_PRESETS.map((p) =>
    button(p.label, () => {
      store.update('all', (c) => p.apply(c));
      if (p.id === 'single' || p.id === 'compound') store.rotating = true;
      if (p.id === 'static' || p.id === 'projection') store.rotating = false;
      presetInfo.textContent = `${p.label}: ${p.conditions}`;
      store.emit('hyperRotation');
    }),
  );
  root.append(section('Presets', h('div', { class: 'row btns' }, ...presetBtns), presetInfo));

  // ── 4D rotation ─────────────────────────────────────────────
  const planeRows = PLANES.map((p, k) => {
    const range = h('input', { type: 'range', min: '-180', max: '180', step: '0.1' });
    const num = h('input', { type: 'number', min: '-180', max: '180', step: '0.1', class: 'ang' });
    const auto = h('input', { type: 'checkbox', title: `auto rotate ${p}` });
    const speed = h('input', { type: 'number', step: '0.5', class: 'spd', title: 'degrees per second' });
    const setAngle = (v: number) => {
      if (!Number.isFinite(v)) return;
      upd('hyperRotation', () => (H().rotation.angles[k] = Math.max(-180, Math.min(180, v))));
    };
    range.addEventListener('input', () => {
      setAngle(parseFloat(range.value));
      num.value = H().rotation.angles[k].toFixed(1);
    });
    num.addEventListener('input', () => setAngle(parseFloat(num.value)));
    auto.addEventListener('change', () => upd('hyperRotation', () => (H().rotation.auto[k] = auto.checked)));
    speed.addEventListener('input', () => {
      const v = parseFloat(speed.value);
      if (Number.isFinite(v)) upd('hyperRotation', () => (H().rotation.speed[k] = v));
    });
    const el = h('div', { class: 'row plane' }, h('label', { class: 'lbl pl' }, p), range, num, auto, speed, h('span', { class: 'note' }, '°/s'));
    const refresh = (full = true) => {
      const a = H().rotation.angles[k];
      range.value = String(a);
      if (full || document.activeElement !== num) num.value = a.toFixed(1);
      auto.checked = H().rotation.auto[k];
      if (document.activeElement !== speed) speed.value = String(H().rotation.speed[k]);
    };
    return { el, refresh };
  });
  const multiplier = add(numberControl({ label: 'speed ×', min: 0, max: 4, step: 0.05, get: () => H().rotation.multiplier, set: (v) => upd('hyperRotation', () => (H().rotation.multiplier = v)) }));
  root.append(
    section(
      '4D rotation',
      h('div', { class: 'row plane head' }, h('span', { class: 'lbl pl' }, ''), h('span', { class: 'grow' }, 'angle −180°…180°'), h('span', {}, 'auto · speed')),
      ...planeRows.map((r) => r.el),
      multiplier.el,
      h(
        'div',
        { class: 'row btns' },
        button('zero angles', () => upd('hyperRotation', () => (H().rotation.angles = [0, 0, 0, 0, 0, 0]))),
        button('auto: none', () => upd('hyperRotation', () => (H().rotation.auto = [false, false, false, false, false, false]))),
        button('auto: all', () => upd('hyperRotation', () => (H().rotation.auto = [true, true, true, true, true, true]))),
      ),
    ),
  );

  // ── Rotation order ──────────────────────────────────────────
  const orderList = h('div', { class: 'order' });
  const drawOrder = () => {
    orderList.replaceChildren(
      ...H().rotation.order.map((p, i) => {
        const up = button('↑', () => move(i, -1));
        const down = button('↓', () => move(i, 1));
        up.disabled = i === 0;
        down.disabled = i === 5;
        return h('div', { class: 'row ord' }, h('span', { class: 'ordn' }, String(i + 1)), h('span', { class: 'grow' }, p), up, down);
      }),
    );
  };
  const move = (i: number, d: number) => {
    upd('hyperRotation', () => {
      const o = H().rotation.order;
      const j = i + d;
      [o[i], o[j]] = [o[j], o[i]];
    });
    drawOrder();
  };
  const setOrder = (o: readonly PlaneId[]) => {
    upd('hyperRotation', () => (H().rotation.order = [...o]));
    drawOrder();
  };
  const ab = add(checkbox('show default order (A/B)', () => store.compareDefaultOrder, (v) => {
    store.compareDefaultOrder = v;
    store.emit('hyperRotation');
  }));
  root.append(
    section(
      'Rotation order',
      h('div', { class: 'hint' }, 'applied top → bottom: M = R₆ ··· R₂ · R₁'),
      orderList,
      h('div', { class: 'row btns' }, button('default', () => setOrder(DEFAULT_ORDER)), button('reverse', () => setOrder([...DEFAULT_ORDER].reverse()))),
      ab.el,
    ),
  );

  // ── Projection ──────────────────────────────────────────────
  const P = () => H().projection;
  const kind = add(segmented<ProjectionKind>({
    label: '',
    options: [
      { value: '4d-3d', label: '4D→3D' },
      { value: '4d-2d', label: '4D→2D' },
      { value: '4d-3d-2d', label: '4D→3D→2D' },
    ],
    get: () => P().kind,
    set: (v) => upd('hyperProjection', () => (P().kind = v)),
  }));
  const method = add(segmented<ProjectionMethod4>({ label: '4D proj', options: [{ value: 'orthographic', label: 'ortho' }, { value: 'perspective', label: 'persp' }], get: () => P().method, set: (v) => upd('hyperProjection', () => (P().method = v)) }));
  const drop = add(segmented<AxisId>({ label: 'exclude', options: AXIS_OPTS, get: () => P().drop, set: (v) => upd('hyperProjection', () => (P().drop = v)) }));
  const ax = add(selectControl<AxisId>({ label: '2D x', options: AXIS_OPTS, get: () => P().axes2d[0], set: (v) => upd('hyperProjection', () => (P().axes2d[0] = v)) }));
  const ay = add(selectControl<AxisId>({ label: '2D y', options: AXIS_OPTS, get: () => P().axes2d[1], set: (v) => upd('hyperProjection', () => (P().axes2d[1] = v)) }));
  const dist = add(numberControl({ label: 'distance', min: 0, max: 10, step: 0.01, get: () => P().distance, set: (v) => upd('hyperProjection', () => (P().distance = v)), title: 'factor = distance / (distance − w)' }));
  const near = add(numberControl({ label: 'near clip', min: 0.001, max: 1, step: 0.001, get: () => P().nearClip, set: (v) => upd('hyperProjection', () => (P().nearClip = Math.max(1e-6, v))), title: 'points with distance − w below this are excluded' }));
  const disp = add(numberControl({ label: 'display ×', min: 1, max: 400, step: 1, get: () => P().displayScale, set: (v) => upd('hyperProjection', () => (P().displayScale = v)) }));
  const cyc = add(checkbox('projection study cycle', () => H().projectionCycle.enabled, (v) => upd('hyperProjection', () => (H().projectionCycle.enabled = v))));
  const cycI = add(numberControl({ label: 'cycle s', min: 0.5, max: 10, step: 0.5, get: () => H().projectionCycle.interval, set: (v) => upd('hyperProjection', () => (H().projectionCycle.interval = Math.max(0.2, v))) }));
  const projNote = h('div', { class: 'hint' });
  root.append(section('Projection', kind.el, projNote, method.el, drop.el, ax.el, ay.el, dist.el, near.el, disp.el, cyc.el, cycI.el));

  // ── 4D normalization ────────────────────────────────────────
  const N = () => H().normalization;
  const mode = add(selectControl<Normalization4>({
    label: 'mode',
    options: [
      { value: 'raw', label: 'raw' },
      { value: 'minmax', label: 'min-max' },
      { value: 'log', label: 'logarithmic' },
      { value: 'standard', label: 'standardization' },
      { value: 'fixed', label: 'fixed scale' },
    ],
    get: () => N().mode,
    set: (v) => upd('hyperNorm', () => (N().mode = v)),
  }));
  const center = add(segmented<Center4>({ label: 'center', options: [{ value: 'none', label: 'none' }, { value: 'mid', label: 'mid' }, { value: 'mean', label: 'mean' }], get: () => N().center, set: (v) => upd('hyperNorm', () => (N().center = v)) }));
  const weights = AXES.map((a, k) =>
    add(numberControl({ label: `${a} weight`, min: 0, max: 1, step: 0.01, get: () => N().weight[k], set: (v) => upd('hyperNorm', () => (N().weight[k] = v)), title: 'influence of the axis on the 4D structure (0 removes it)' })),
  );
  const axisTable = h('div', { class: 'axtable' }, h('div', { class: 'axrow head' }, h('span', {}, ''), h('span', {}, 'scale'), h('span', {}, 'offset'), h('span', {}, 'fixed ref')));
  const axisInputs: (() => void)[] = [];
  AXES.forEach((a, k) => {
    const cell = (key: 'weight' | 'scale' | 'offset' | 'fixedRef', step: string) => {
      const inp = h('input', { type: 'number', step });
      inp.addEventListener('input', () => {
        const v = parseFloat(inp.value);
        if (Number.isFinite(v)) upd('hyperNorm', () => (N()[key][k] = v));
      });
      axisInputs.push(() => {
        if (document.activeElement !== inp) inp.value = String(N()[key][k]);
      });
      return inp;
    };
    axisTable.append(h('div', { class: 'axrow' }, h('span', { class: 'axl' }, a), cell('scale', '0.1'), cell('offset', '0.01'), cell('fixedRef', '1')));
  });
  const refInfo = h('div', { class: 'hint' });
  root.append(
    section(
      '4D normalization',
      h('div', { class: 'hint' }, 'p = (norm(v) − center + offset) · scale · weight'),
      mode.el,
      center.el,
      ...weights.map((w) => w.el),
      axisTable,
      h('div', { class: 'row btns' },
        button('lock as reference', () => hooks.lockReference(), 'use this text’s statistics for every text'),
        button('use own', () => upd('hyperNorm', () => (N().reference = null)), 'use the current text’s statistics'),
      ),
      refInfo,
    ),
  );

  // ── Inspector settings ──────────────────────────────────────
  root.append(
    section(
      'Inspector',
      add(numberControl({ label: 'tolerance', min: 0.0001, max: 0.1, step: 0.0001, get: () => H().inspector.tolerance, set: (v) => upd('hyperInspector', () => (H().inspector.tolerance = Math.max(1e-9, v))), title: 'cell size in normalized 4D units' })).el,
      add(numberControl({ label: 'screen px', min: 0.25, max: 10, step: 0.25, get: () => H().inspector.screenTolerance, set: (v) => upd('hyperInspector', () => (H().inspector.screenTolerance = Math.max(0.01, v))), title: 'cell size in pixels for 4D→3D→2D' })).el,
      h('div', { class: 'hint' }, 'coincidence = points quantized into the same cell; a spatial measure only, not an information-theoretic loss'),
    ),
  );

  const refreshProjectionVisibility = () => {
    const k = P().kind;
    const is2 = k === '4d-2d';
    method.el.style.display = is2 ? 'none' : '';
    drop.el.style.display = is2 ? 'none' : '';
    ax.el.style.display = is2 ? '' : 'none';
    ay.el.style.display = is2 ? '' : 'none';
    dist.el.style.opacity = !is2 && P().method === 'perspective' ? '1' : '0.35';
    near.el.style.opacity = dist.el.style.opacity;
    projNote.textContent =
      k === '4d-3d'
        ? '4D → 3D, observed as a 3D object (camera free)'
        : k === '4d-2d'
          ? '4D → 2D directly onto two axes (camera locked to the plane)'
          : '4D → 3D, then the 3D camera projects to 2D (coincidence measured on screen)';
  };

  const refresh = () => {
    for (const c of controls) c.refresh();
    for (const r of planeRows) r.refresh();
    for (const f of axisInputs) f();
    drawOrder();
    refreshProjectionVisibility();
    refInfo.textContent = hooks.referenceInfo();
  };
  store.subscribe((scopes) => {
    if (scopes.has('all') || scopes.has('hyperProjection') || scopes.has('hyperNorm') || scopes.has('hyperInspector') || scopes.has('text') || scopes.has('encoding')) refresh();
    else if (scopes.has('hyperRotation')) {
      for (const r of planeRows) r.refresh(false);
      multiplier.refresh();
      ab.refresh();
    }
  });
  refresh();
  return { refresh, syncAngles: () => planeRows.forEach((r) => r.refresh(false)) };
}

/** Lightweight per-frame sync of angle readouts while auto-rotating. */
export function angleReadout(angles: readonly number[]): string {
  return PLANES.map((p, i) => `${p} ${angles[i].toFixed(1).padStart(6)}`).join('  ');
}
