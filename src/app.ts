import * as THREE from 'three';
import { encodeText, occurrencesOf } from './encoding';
import type { EncodedText, EncodingField } from './encoding';
import { visibleUnit } from './encoding/text';
import { computeStructure } from './mapping';
import { advance, getEasing, interpolatePositions, verifyTransformation } from './transformation';
import { Observer } from './projection';
import { SculptureRenderer, boundsOf } from './rendering';
import { downloadText, encodingToCSV, encodingToJSON, parseExperiment, pickTextFile, serializeExperiment, textHash } from './export';
import { defaultConfig } from './state/config';
import type { ChangeScope } from './state/store';
import { Store } from './state/store';
import { buildLeftPanel } from './ui/leftPanel';
import { buildRightPanel } from './ui/rightPanel';
import { buildTimeline } from './ui/timeline';
import { drawNormalization } from './ui/normPlot';
import { h } from './ui/controls';
import { SAMPLES } from './ui/samples';

/**
 * Controller. Data flow (one direction):
 *   text ─encoding→ EncodedText ─mapping→ from/to Float32Array
 *        ─transformation(t)→ current Float32Array ─rendering→ GPU
 * Observation (camera) is independent of all coordinates.
 */
export function startApp(root: HTMLElement): void {
  const store = new Store(SAMPLES[0].text, defaultConfig());

  // ── layout skeleton ──
  const left = h('aside', { class: 'panel left' });
  const right = h('aside', { class: 'panel right' });
  const canvas = h('canvas', { class: 'view' });
  const hudTop = h('div', { class: 'hud top' });
  const hudSel = h('div', { class: 'hud bottom' });
  const stage = h('main', { class: 'stage' }, canvas, hudTop, hudSel);
  const header = h(
    'header',
    { class: 'bar' },
    h('span', { class: 'title' }, 'THE OTHER WORK'),
    h('span', { class: 'sub' }, 'text → encoding → space → transformation → observation'),
  );
  const bottom = h('footer', { class: 'panel bottom' });
  root.append(header, left, stage, right, bottom);

  // ── engines ──
  const renderer = new SculptureRenderer(canvas);
  const observer = new Observer(canvas);
  let enc: EncodedText = encodeText(store.text, store.config.encoding);
  let fromPos: Float32Array = new Float32Array(0);
  let toPos: Float32Array = new Float32Array(0);
  let curPos: Float32Array = new Float32Array(0);
  let selected = -1;
  let axesOn = false;
  let dirty = true;
  observer.onChange = () => (dirty = true);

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

  const refreshRight = buildRightPanel(right, store, {
    unitCount: () => enc.count,
    setView: (v) => observer.setView(v),
    resetCamera: () => observer.reset(),
    fit: () => observer.fit(),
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
        applyAll(true);
      } catch (err) {
        flash(`load failed: ${(err as Error).message}`);
      }
    },
    exportPNG: () => {
      renderer.render(observer.camera);
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `observation-${textHash(store.text)}-${Date.now()}.png`;
      a.click();
    },
    normPlotCanvas: normCanvas,
    normPlotField: normField,
    redrawNormPlot,
    normPlotInfo: normInfo,
  });

  const timeline = buildTimeline(store);
  bottom.append(timeline.el);

  // ── computation ──
  const recomputeEncoding = () => {
    enc = encodeText(store.text, store.config.encoding);
    renderer.setTopology(enc.count, enc.prev);
    curPos = new Float32Array(enc.count * 3);
    if (selected >= enc.count) selected = -1;
    leftPanel.setEncoding(enc);
  };

  const recomputeStructures = () => {
    const tr = store.config.transformation;
    fromPos = computeStructure(enc, tr.from, store.config.mapping);
    toPos = computeStructure(enc, tr.to, store.config.mapping);
    observer.setBounds(boundsOf(fromPos, toPos));
    updateAxes();
  };

  const interpolate = () => {
    const tr = store.config.transformation;
    interpolatePositions(fromPos, toPos, tr.t, curPos, getEasing(tr.easing));
    renderer.setPositions(curPos);
    const v = verifyTransformation(enc.count, fromPos, toPos, curPos);
    timeline.setVerification(`units ${enc.count} → ${v.units} · index preserved ${v.ok ? '✓' : '✗'}`, v.ok);
    dirty = true;
  };

  const applyRendering = () => {
    const r = store.config.rendering;
    renderer.setMode(r.mode);
    renderer.setStyle(r.pointSize, r.pointOpacity, r.lineOpacity);
    dirty = true;
  };

  const updateAxes = () => {
    const b = boundsOf(fromPos, toPos);
    renderer.setAxesVisible(axesOn, b.radius + b.center.length());
    dirty = true;
  };

  const updateHud = () => {
    const tr = store.config.transformation;
    hudTop.textContent = `t ${(tr.t * 100).toFixed(1)}%   ${store.config.observation.projection}   N=${enc.n}`;
    if (selected >= 0 && selected < enc.count) {
      const i = selected;
      const p = [curPos[3 * i], curPos[3 * i + 1], curPos[3 * i + 2]].map((v) => v.toFixed(2)).join(', ');
      hudSel.textContent = `#${i}  “${visibleUnit(enc.units[i])}”  S ${enc.S[i]}  C ${enc.C[i]}  R ${enc.R[i]}  D ${enc.D[i]}   (${p})`;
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

  function applyAll(fromFile: boolean): void {
    leftPanel.refresh();
    recomputeEncoding();
    recomputeStructures();
    interpolate();
    applyRendering();
    observer.setProjection(store.config.observation.projection);
    if (fromFile && store.config.observation.camera) observer.setPose(store.config.observation.camera);
    else observer.reset();
    refreshRight();
    timeline.refresh();
    redrawNormPlot();
    select(-1, 'table');
  }

  store.subscribe((scopes: Set<ChangeScope>) => {
    const has = (s: ChangeScope) => scopes.has(s) || scopes.has('all');
    if (has('text') || has('encoding')) {
      recomputeEncoding();
      recomputeStructures();
      interpolate();
      redrawNormPlot();
      select(selected, 'table');
      if (store.config.observation.autoFit) observer.fit();
    } else if (has('mapping') || has('structure')) {
      recomputeStructures();
      interpolate();
      if (has('mapping')) redrawNormPlot();
      if (has('structure') && store.config.observation.autoFit) observer.fit();
    } else if (has('t')) {
      interpolate();
    }
    if (has('rendering')) applyRendering();
    if (has('observation')) observer.setProjection(store.config.observation.projection);
    timeline.refresh();
    updateHud();
  });

  // ── picking: nearest projected point within 8px ──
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
    let best = -1;
    let bestD = 64;
    for (let i = 0; i < enc.count; i++) {
      v.set(curPos[3 * i], curPos[3 * i + 1], curPos[3 * i + 2], 1).applyMatrix4(m);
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
  };
  new ResizeObserver(resize).observe(stage);
  new ResizeObserver(redrawNormPlot).observe(normCanvas);

  // ── keyboard ──
  window.addEventListener('keydown', (e) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT') return;
    if (e.code === 'Space') {
      e.preventDefault();
      store.playing = !store.playing;
      store.emit('playback');
    } else if (e.key === 'Escape') select(-1, 'view');
  });

  // ── frame loop ──
  let last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (store.playing) {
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
