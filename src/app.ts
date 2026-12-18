import * as THREE from 'three';
import { encodeText, occurrencesOf } from './encoding';
import type { EncodedText, EncodingField } from './encoding';
import { visibleUnit } from './encoding/text';
import { computeStructure } from './mapping';
import { advance, getEasing, interpolatePositions, verifyTransformation } from './transformation';
import { Observer } from './projection';
import { SculptureRenderer, boundsOf, computeColors } from './rendering';
import { downloadText, encodingToCSV, encodingToJSON, parseExperiment, pickTextFile, serializeExperiment, textHash } from './export';
import { AXES, DEFAULT_ORDER, HyperEngine, PROJECTION_CYCLE, advanceRotation, coincidentWith, measureOverlap } from './hyper';
import type { OverlapResult, ProjectionResult } from './hyper';
import { defaultConfig } from './state/config';
import type { LabMode } from './state/config';
import type { ChangeScope } from './state/store';
import { Store } from './state/store';
import { buildLeftPanel } from './ui/leftPanel';
import { buildRightPanel } from './ui/rightPanel';
import { buildTimeline } from './ui/timeline';
import { buildHyperPanel } from './ui/hyperPanel';
import { buildHyperTransport } from './ui/hyperTransport';
import { drawNormalization } from './ui/normPlot';
import { h, segmented } from './ui/controls';
import { SAMPLES } from './ui/samples';

/**
 * Controller. Two laboratory modes share encoding, rendering and observation:
 *
 *  transform3d (Phase 1–3)
 *    text ─encoding→ EncodedText ─mapping→ from/to ─transformation(t)→ xyz ─rendering→ GPU
 *  hyper4d (Phase 4)
 *    text ─encoding→ EncodedText → raw4 (S,C,R,D) ─normalize→ base4
 *         ─rotation M (per frame, from angles)→ rot4 ─4D projection→ xyz + mask ─rendering→ GPU
 *
 * Observation (3D camera) is independent of both pipelines.
 */
export function startApp(root: HTMLElement): void {
  const store = new Store(SAMPLES[0].text, defaultConfig());

  // ── layout skeleton ──
  const left = h('aside', { class: 'panel left' });
  const right = h('aside', { class: 'panel right' });
  const rightTransform = h('div', { class: 'modebox' });
  const rightHyper = h('div', { class: 'modebox' });
  const rightCommon = h('div', { class: 'modebox' });
  right.append(rightTransform, rightHyper, rightCommon);
  const canvas = h('canvas', { class: 'view' });
  const hudTop = h('div', { class: 'hud top' });
  const hudSel = h('div', { class: 'hud bottom' });
  const inspector = h('div', { class: 'inspector' });
  const stage = h('main', { class: 'stage' }, canvas, hudTop, hudSel, inspector);
  const modeSwitch = segmented<LabMode>({
    label: '',
    options: [
      { value: 'transform3d', label: '1–3 · 3D transform' },
      { value: 'hyper4d', label: '4 · 4D projection' },
    ],
    get: () => store.config.mode,
    set: (v) => store.update('mode', (c) => (c.mode = v)),
  });
  const header = h(
    'header',
    { class: 'bar' },
    h('span', { class: 'title' }, 'f(r,o)m'),
    h('span', { class: 'sub' }, 'text → encoding → space → transformation → observation'),
    h('span', { class: 'grow' }),
    modeSwitch.el,
  );
  const bottom = h('footer', { class: 'panel bottom' });

  // Compact layouts (phones): one side panel at a time, chosen with tabs.
  const tabText = h('button', { type: 'button' }, 'text · encoding');
  const tabControls = h('button', { type: 'button' }, 'controls');
  const mtabs = h('nav', { class: 'mtabs' }, tabText, tabControls);
  const showPanel = (which: 'left' | 'right') => {
    root.classList.toggle('show-left', which === 'left');
    root.classList.toggle('show-right', which === 'right');
    tabText.classList.toggle('on', which === 'left');
    tabControls.classList.toggle('on', which === 'right');
  };
  tabText.addEventListener('click', () => showPanel('left'));
  tabControls.addEventListener('click', () => showPanel('right'));
  showPanel('right');
  root.append(header, left, stage, right, bottom, mtabs);

  // The inspector can be collapsed to its title line (collapsed by default on small screens).
  const compact = window.matchMedia('(max-width: 820px), (max-height: 560px)');
  if (compact.matches) inspector.classList.add('collapsed');
  inspector.addEventListener('click', () => {
    inspector.classList.toggle('collapsed');
    inspectorDirty = true;
    updateInspector();
  });

  // ── engines ──
  const renderer = new SculptureRenderer(canvas);
  const observer = new Observer(canvas);
  const hyper = new HyperEngine();
  let enc: EncodedText = encodeText(store.text, store.config.encoding);
  let fromPos: Float32Array = new Float32Array(0);
  let toPos: Float32Array = new Float32Array(0);
  let curPos: Float32Array = new Float32Array(0);
  let colors: Float32Array = new Float32Array(0);
  let screenPos: Float32Array = new Float32Array(0);
  let hyperResult: ProjectionResult | null = null;
  let selected = -1;
  let axesOn = false;
  let dirty = true;
  let inspectorDirty = true;
  observer.onChange = () => {
    dirty = true;
    if (store.config.hyper.projection.kind === '4d-3d-2d') inspectorDirty = true;
  };

  const isHyper = () => store.config.mode === 'hyper4d';
  /** Coordinates currently drawn (for picking, HUD, bounds). */
  const shown = (): Float32Array => (isHyper() ? hyper.proj.pos : curPos);
  const shownMask = (): Uint8Array | null => (isHyper() && hyperResult && hyperResult.clipped > 0 ? hyper.proj.mask : null);

  // ── panels ──
  const normCanvas = h('canvas', { class: 'normplot' });
  const normInfo = h('div', { class: 'hint' });
  const normField: { value: EncodingField } = { value: 'R' };
  const redrawNormPlot = () => {
    normInfo.textContent = drawNormalization(normCanvas, enc, normField.value, store.config.mapping.normalization, store.config.mapping.fixedRef);
  };

  const leftPanel = buildLeftPanel(left, store, {
    exportCSV: () => downloadText(`encoding-${textHash(store.text)}.csv`, '\ufeff' + encodingToCSV(enc), 'text/csv'),
    exportJSON: () => downloadText(`encoding-${textHash(store.text)}.json`, JSON.stringify(encodingToJSON(enc), null, 1), 'application/json'),
    loadTextFile: async () => {
      const t = await pickTextFile('.txt,text/plain');
      if (t === null) return;
      store.setText(t);
      leftPanel.refresh();
    },
    select: (i, from) => select(i, from),
  });

  const exportPNG = () => {
    renderer.render(observer.camera);
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `observation-${textHash(store.text)}-${Date.now()}.png`;
    a.click();
  };

  const refreshRight = buildRightPanel({ transform: rightTransform, common: rightCommon }, store, {
    unitCount: () => enc.count,
    setView: (v) => observer.setView(v),
    resetCamera: () => {
      fitBounds();
      observer.reset();
    },
    fit: () => {
      fitBounds();
      observer.fit();
    },
    setAxes: (v) => {
      axesOn = v;
      updateAxes();
    },
    axesVisible: () => axesOn,
    saveExperiment: (includeText) => {
      store.config.observation.camera = observer.getPose();
      downloadText(`experiment-${textHash(store.text)}.json`, serializeExperiment(store.text, store.config, includeText), 'application/json');
    },
    loadExperiment: async () => {
      const json = await pickTextFile('.json,application/json');
      if (json === null) return;
      try {
        const loaded = parseExperiment(json);
        if (loaded.text !== null) store.text = loaded.text;
        else if (loaded.textHash && loaded.textHash !== textHash(store.text)) {
          flash('config applied — text differs from the one it was saved with');
        }
        store.config = loaded.config;
        store.playing = false;
        store.rotating = false;
        applyAll(true);
      } catch (err) {
        flash(`load failed: ${(err as Error).message}`);
      }
    },
    exportPNG,
    normPlotCanvas: normCanvas,
    normPlotField: normField,
    redrawNormPlot,
    normPlotInfo: normInfo,
  });

  const hyperPanel = buildHyperPanel(rightHyper, store, {
    lockReference: () => {
      store.update('hyperNorm', (c) => (c.hyper.normalization.reference = JSON.parse(JSON.stringify(hyper.ownStats))));
      flash('normalization reference locked to the current text');
    },
    referenceInfo: () => {
      const ref = store.config.hyper.normalization.reference;
      const st = ref ?? hyper.ownStats;
      const desc = AXES.map((a, k) => `${a} ${st[k].min}–${st[k].max}`).join('  ');
      return `${ref ? 'shared reference' : 'own statistics'} · ${desc}`;
    },
  });

  const timeline = buildTimeline(store);
  const hyperTransport = buildHyperTransport(store, { toggleRecord: () => toggleRecord(), snapshot: exportPNG });
  bottom.append(timeline.el, hyperTransport.el);

  // ── Phase 1–3 computation ──
  const recomputeEncoding = () => {
    enc = encodeText(store.text, store.config.encoding);
    renderer.setTopology(enc.count, enc.prev);
    curPos = new Float32Array(enc.count * 3);
    colors = new Float32Array(enc.count * 3);
    screenPos = new Float32Array(enc.count * 3);
    hyper.setEncoding(enc);
    hyper.normalize(store.config.hyper);
    if (selected >= enc.count) selected = -1;
    leftPanel.setEncoding(enc);
    inspectorDirty = true;
  };

  const recomputeStructures = () => {
    const tr = store.config.transformation;
    fromPos = computeStructure(enc, tr.from, store.config.mapping);
    toPos = computeStructure(enc, tr.to, store.config.mapping);
  };

  const interpolate = () => {
    const tr = store.config.transformation;
    interpolatePositions(fromPos, toPos, tr.t, curPos, getEasing(tr.easing));
    renderer.setPositions(curPos);
    renderer.setMask(null);
    const v = verifyTransformation(enc.count, fromPos, toPos, curPos);
    timeline.setVerification(`units ${enc.count} → ${v.units} · index preserved ${v.ok ? '✓' : '✗'}`, v.ok);
    dirty = true;
  };

  // ── Phase 4 computation ──
  const hyperFrame = () => {
    const h4 = store.config.hyper;
    hyperResult = hyper.frame(h4, store.compareDefaultOrder ? DEFAULT_ORDER : h4.rotation.order);
    renderer.setPositions(hyper.proj.pos);
    renderer.setMask(hyperResult.clipped > 0 ? hyper.proj.mask : null);
    if (store.config.rendering.color === 'hidden') applyColors();
    inspectorDirty = true;
    dirty = true;
  };

  const applyColors = () => {
    const r = store.config.rendering;
    const hidden = isHyper() && hyperResult
      ? { hidden: hyper.proj.hidden, hiddenCount: (hyperResult.excluded.length === 2 ? 2 : 1) as 1 | 2, mask: shownMask() }
      : null;
    computeColors(r.color, r.palette, enc, colors, hidden);
    renderer.setColors(colors);
    dirty = true;
  };

  const applyRendering = () => {
    const r = store.config.rendering;
    renderer.setMode(r.mode);
    renderer.setStyle(r.pointSize, r.pointOpacity, r.lineOpacity);
    applyColors();
  };

  /** Camera framing bounds for the current mode (excluded points ignored). */
  const fitBounds = () => {
    if (isHyper()) {
      const mask = shownMask();
      if (!mask) observer.setBounds(boundsOf(hyper.proj.pos));
      else {
        const vis: number[] = [];
        for (let i = 0; i < enc.count; i++) if (mask[i]) vis.push(hyper.proj.pos[3 * i], hyper.proj.pos[3 * i + 1], hyper.proj.pos[3 * i + 2]);
        observer.setBounds(boundsOf(Float32Array.from(vis)));
      }
    } else observer.setBounds(boundsOf(fromPos, toPos));
    updateAxes();
  };

  const updateAxes = () => {
    const b = isHyper() ? boundsOf(hyper.proj.pos) : boundsOf(fromPos, toPos);
    renderer.setAxesVisible(axesOn, b.radius + b.center.length());
    dirty = true;
  };

  /** Camera constraints of the 4D projection kind (direct 2D locks the camera to the plane). */
  let cameraLocked = false;
  const applyCameraConstraints = () => {
    const lock = isHyper() && store.config.hyper.projection.kind === '4d-2d';
    if (lock && !cameraLocked) {
      observer.setProjection('orthographic');
      fitBounds();
      observer.setView('front');
      observer.setRotateEnabled(false);
    } else if (!lock && cameraLocked) {
      observer.setRotateEnabled(true);
      observer.setProjection(store.config.observation.projection);
    }
    cameraLocked = lock;
  };

  // ── information loss inspector ──
  let lastOverlap: OverlapResult | null = null;
  let lastOrderDelta: { mean: number; max: number } | null = null;
  const updateInspector = () => {
    inspectorDirty = false;
    if (!isHyper() || !hyperResult) {
      inspector.style.display = 'none';
      return;
    }
    inspector.style.display = '';
    const h4 = store.config.hyper;
    const P = h4.projection;
    const mask = shownMask();
    let dimLabel: string;
    let tolLabel: string;
    if (P.kind === '4d-3d-2d') {
      // measure in screen pixels after the camera projection
      const cam = observer.camera;
      cam.updateMatrixWorld();
      const m = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      const e = m.elements;
      const rect = canvas.getBoundingClientRect();
      const p = hyper.proj.pos;
      let behind = 0;
      const camMask = new Uint8Array(enc.count);
      for (let i = 0; i < enc.count; i++) {
        if (mask && !mask[i]) continue;
        const x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2];
        const w = e[3] * x + e[7] * y + e[11] * z + e[15];
        if (!(w > 0)) {
          behind++;
          continue;
        }
        screenPos[3 * i] = (((e[0] * x + e[4] * y + e[8] * z + e[12]) / w + 1) / 2) * rect.width;
        screenPos[3 * i + 1] = ((1 - (e[1] * x + e[5] * y + e[9] * z + e[13]) / w) / 2) * rect.height;
        screenPos[3 * i + 2] = 0;
        camMask[i] = 1;
      }
      lastOverlap = measureOverlap(screenPos, camMask, enc.count, 2, h4.inspector.screenTolerance);
      dimLabel = `4 → 3 → 2 (${P.method} 4D, ${store.config.observation.projection} camera)`;
      tolLabel = `${h4.inspector.screenTolerance} px on screen${behind ? ` · ${behind} behind camera` : ''}`;
    } else {
      const dims = P.kind === '4d-2d' ? 2 : 3;
      lastOverlap = measureOverlap(hyper.proj.pos, mask, enc.count, dims, h4.inspector.tolerance * P.displayScale);
      dimLabel = P.kind === '4d-2d' ? '4 → 2 (direct)' : `4 → 3 (${P.method})`;
      tolLabel = `${h4.inspector.tolerance} normalized units`;
    }
    lastOrderDelta = hyper.orderDelta(h4, store.compareDefaultOrder ? h4.rotation.order : DEFAULT_ORDER);
    const o = lastOverlap;
    const lines = [
      `${inspector.classList.contains('collapsed') ? '▸' : '▾'} INFORMATION LOSS INSPECTOR`,
      `characters          ${enc.chars.length}`,
      `distinct characters ${enc.distinct.length}${enc.n > 1 ? `  (units N=${enc.n}: ${enc.count})` : ''}`,
      `4D coordinates      ${hyper.count}`,
      `distinct 4D coords  ${hyper.distinct4}`,
      `projection          ${dimLabel}`,
      `excluded axes       ${hyperResult.excluded.join(', ')}   kept ${hyperResult.kept.join(', ')}`,
      `out of range        ${hyperResult.clipped}`,
      `coincident points   ${o.overlapping} in ${o.sharedCells} cells  (${o.cells} occupied / ${o.measured} measured)`,
      `tolerance           ${tolLabel}`,
      `order Δ vs ${store.compareDefaultOrder ? 'custom ' : 'default'}   mean ${lastOrderDelta.mean.toFixed(4)}  max ${lastOrderDelta.max.toFixed(4)}`,
    ];
    inspector.textContent = inspector.classList.contains('collapsed') ? lines[0] : lines.join('\n');
  };

  const updateHud = () => {
    if (isHyper()) {
      const P = store.config.hyper.projection;
      hudTop.textContent = `4D · ${P.kind.replace(/-/g, '→').toUpperCase()} · ${P.kind === '4d-2d' ? 'direct' : P.method}   camera ${cameraLocked ? 'locked plane' : store.config.observation.projection}${store.compareDefaultOrder ? '   [default order]' : ''}`;
    } else {
      const tr = store.config.transformation;
      hudTop.textContent = `t ${(tr.t * 100).toFixed(1)}%   ${store.config.observation.projection}   N=${enc.n}`;
    }
    const pos = shown();
    if (selected >= 0 && selected < enc.count) {
      const i = selected;
      const p = [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]].map((v) => v.toFixed(2)).join(', ');
      let text = `#${i}  “${visibleUnit(enc.units[i])}”  S ${enc.S[i]}  C ${enc.C[i]}  R ${enc.R[i]}  D ${enc.D[i]}   (${p})`;
      if (isHyper()) {
        const b = Array.from(hyper.base4.subarray(4 * i, 4 * i + 4), (v) => v.toFixed(3)).join(', ');
        const r = Array.from(hyper.rot4.subarray(4 * i, 4 * i + 4), (v) => v.toFixed(3)).join(', ');
        text += `\nnormalized (${b})   rotated (${r})${hyper.proj.mask[i] ? '' : '   — out of range'}`;
        const P = store.config.hyper.projection;
        const same =
          P.kind === '4d-3d-2d'
            ? coincidentWith(screenPos, null, enc.count, 2, store.config.hyper.inspector.screenTolerance, i)
            : coincidentWith(hyper.proj.pos, shownMask(), enc.count, P.kind === '4d-2d' ? 2 : 3, store.config.hyper.inspector.tolerance * P.displayScale, i);
        if (same.length > 1) {
          const list = same.slice(0, 8).map((j) => `#${j} “${visibleUnit(enc.units[j])}” (${enc.S[j]},${enc.C[j]},${enc.R[j]},${enc.D[j]})`).join('  ');
          text += `\ncoincident ${same.length}: ${list}${same.length > 8 ? ' …' : ''}`;
        }
      }
      hudSel.textContent = text;
    } else {
      hudSel.textContent = `${enc.count} units · ${enc.distinct.length} distinct`;
    }
  };

  function select(i: number, from: 'table' | 'text' | 'view'): void {
    selected = i >= 0 && i < enc.count ? i : -1;
    renderer.setHighlight(selected >= 0 ? occurrencesOf(enc, selected) : [], selected);
    leftPanel.table.setSelected(selected, from !== 'table');
    if (from !== 'text' && selected >= 0) leftPanel.revealInText(enc, selected);
    updateHud();
    dirty = true;
  }

  const showModeUI = () => {
    const hy = isHyper();
    rightTransform.style.display = hy ? 'none' : '';
    rightHyper.style.display = hy ? '' : 'none';
    timeline.el.style.display = hy ? 'none' : '';
    hyperTransport.el.style.display = hy ? '' : 'none';
    modeSwitch.refresh();
  };

  /** Recompute everything for the current mode. */
  const enterMode = (fit: boolean) => {
    showModeUI();
    if (isHyper()) {
      store.playing = false;
      hyperFrame();
    } else {
      store.rotating = false;
      interpolate();
    }
    applyCameraConstraints();
    applyColors();
    if (fit) {
      fitBounds();
      if (!cameraLocked) observer.fit();
    }
    updateInspector();
    updateHud();
  };

  function applyAll(fromFile: boolean): void {
    leftPanel.refresh();
    recomputeEncoding();
    recomputeStructures();
    applyRendering();
    cameraLocked = false;
    observer.setRotateEnabled(true);
    observer.setProjection(store.config.observation.projection);
    enterMode(false);
    fitBounds();
    if (fromFile && store.config.observation.camera) observer.setPose(store.config.observation.camera);
    else if (!cameraLocked) observer.reset();
    refreshRight();
    hyperPanel.refresh();
    timeline.refresh();
    hyperTransport.refresh();
    redrawNormPlot();
    select(-1, 'table');
  }

  store.subscribe((scopes: Set<ChangeScope>) => {
    const has = (s: ChangeScope) => scopes.has(s) || scopes.has('all');
    const autoFit = store.config.observation.autoFit;
    if (has('text') || has('encoding')) {
      recomputeEncoding();
      recomputeStructures();
      redrawNormPlot();
      enterMode(autoFit);
      select(selected, 'table');
    } else if (has('mode')) {
      enterMode(true);
    } else if (isHyper()) {
      if (has('hyperNorm')) hyper.normalize(store.config.hyper);
      if (has('hyperNorm') || has('hyperRotation') || has('hyperProjection')) hyperFrame();
      if (has('hyperProjection')) applyCameraConstraints();
      if ((has('hyperNorm') || has('hyperProjection')) && autoFit) {
        fitBounds();
        if (!cameraLocked) observer.fit();
      }
      if (has('hyperInspector')) inspectorDirty = true;
    } else {
      if (has('mapping') || has('structure')) {
        recomputeStructures();
        interpolate();
        if (has('mapping')) redrawNormPlot();
        if (has('structure') && autoFit) {
          fitBounds();
          observer.fit();
        }
      } else if (has('t')) interpolate();
      // mapping changes adjust bounds without moving the camera
      if (has('mapping')) observer.setBounds(boundsOf(fromPos, toPos));
    }
    if (has('rendering')) applyRendering();
    if (has('observation')) {
      if (!cameraLocked) observer.setProjection(store.config.observation.projection);
      inspectorDirty = true;
    }
    timeline.refresh();
    hyperTransport.refresh();
    updateHud();
  });

  // ── picking: nearest projected point within 8px (excluded points skipped) ──
  let downAt: [number, number] | null = null;
  canvas.addEventListener('pointerdown', (e) => (downAt = [e.clientX, e.clientY]));
  canvas.addEventListener('pointerup', (e) => {
    if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 3) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const cam = observer.camera;
    cam.updateMatrixWorld();
    const m = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const v = new THREE.Vector4();
    const pos = shown();
    const mask = shownMask();
    let best = -1;
    let bestD = 64;
    for (let i = 0; i < enc.count; i++) {
      if (mask && !mask[i]) continue;
      v.set(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2], 1).applyMatrix4(m);
      if (v.w <= 0) continue;
      const sx = ((v.x / v.w + 1) / 2) * rect.width;
      const sy = ((1 - v.y / v.w) / 2) * rect.height;
      const d = (sx - mx) ** 2 + (sy - my) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    select(best, 'view');
  });

  // ── resize ──
  const resize = () => {
    const r = stage.getBoundingClientRect();
    renderer.resize(r.width, r.height);
    observer.resize(r.width, r.height);
    dirty = true;
    inspectorDirty = true;
  };
  new ResizeObserver(resize).observe(stage);
  new ResizeObserver(redrawNormPlot).observe(normCanvas);

  // ── keyboard ──
  window.addEventListener('keydown', (e) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT') return;
    if (e.code === 'Space') {
      e.preventDefault();
      if (isHyper()) {
        store.rotating = !store.rotating;
        store.emit('hyperRotation');
      } else {
        store.playing = !store.playing;
        store.emit('playback');
      }
    } else if (e.key === 'Escape') select(-1, 'view');
  });

  // ── video capture of the observation ──
  let recorder: MediaRecorder | null = null;
  function toggleRecord(): void {
    if (recorder) {
      recorder.stop();
      return;
    }
    if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) {
      flash('video capture is not supported in this browser');
      return;
    }
    const chunks: Blob[] = [];
    const type = ['video/webm;codecs=vp9', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
    const rec = new MediaRecorder(canvas.captureStream(60), type ? { mimeType: type } : undefined);
    rec.ondataavailable = (ev) => ev.data.size && chunks.push(ev.data);
    rec.onstop = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }));
      a.download = `rotation-${textHash(store.text)}-${Date.now()}.webm`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      recorder = null;
      hyperTransport.setRecording(false);
    };
    rec.start();
    recorder = rec;
    hyperTransport.setRecording(true);
  }

  // ── frame loop ──
  let last = performance.now();
  let cycleClock = 0;
  let inspectorClock = 0;
  const frame = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (isHyper()) {
      const h4 = store.config.hyper;
      let changed = false;
      if (store.rotating && advanceRotation(h4, dt)) changed = true;
      if (h4.projectionCycle.enabled) {
        cycleClock += dt;
        if (cycleClock >= h4.projectionCycle.interval) {
          cycleClock = 0;
          const i = PROJECTION_CYCLE.findIndex((s) => s.kind === h4.projection.kind && (s.kind === '4d-2d' || s.method === h4.projection.method));
          const next = PROJECTION_CYCLE[(i + 1) % PROJECTION_CYCLE.length];
          store.update('hyperProjection', () => {
            h4.projection.kind = next.kind;
            h4.projection.method = next.method;
          });
        }
      } else cycleClock = 0;
      if (changed) {
        hyperFrame();
        hyperPanel.syncAngles();
        hyperTransport.refresh();
        if (selected >= 0) updateHud();
      }
      inspectorClock += dt;
      if (inspectorDirty && inspectorClock > 0.2) {
        inspectorClock = 0;
        updateInspector();
      }
    } else if (store.playing) {
      const tr = store.config.transformation;
      const next = advance({ t: tr.t, playing: true, direction: tr.direction, loop: tr.loop, speed: tr.speed }, dt);
      tr.t = next.t;
      tr.direction = next.direction;
      store.playing = next.playing;
      interpolate();
      timeline.refresh();
      updateHud();
    }
    if (dirty) {
      renderer.render(observer.camera);
      dirty = false;
    }
    requestAnimationFrame(frame);
  };

  // ── flash messages ──
  const toast = h('div', { class: 'toast' });
  stage.append(toast);
  let toastTimer = 0;
  function flash(msg: string): void {
    toast.textContent = msg;
    toast.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('on'), 3500);
  }

  resize();
  applyAll(false);
  requestAnimationFrame(frame);
}
