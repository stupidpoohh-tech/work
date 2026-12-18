import * as THREE from 'three';
import { encodeText, occurrencesOf } from './encoding';
import type { EncodedText, EncodingField } from './encoding';
import { visibleUnit } from './encoding/text';
import { computeStructure } from './mapping';
import { advance, getEasing, interpolatePositions, verifyTransformation } from './transformation';
import { Observer } from './projection';
import { SculptureRenderer, boundsOf, computeColors, createWebGLRenderer } from './rendering';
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
import type { StudioMode } from './state/config';
import { detectCapabilities, describeCapabilities } from './shader/capabilities';
import { StudioLayer } from './studio/studioLayer';
import type { FieldOverride } from './studio/studioLayer';
import { GeometryPipeline } from './studio/geometryPipeline';
import { resolveInput } from './compare/inputs';
import type { InputKind } from './compare/inputs';
import { buildStudioPanel } from './ui/studioPanel';
import { buildSurfaceTransport } from './ui/surfaceTransport';
import { advance as advancePlayback } from './transformation/player';
import { autoDomain, densityCPU } from './shader/fieldMath';
import { fullWindow, matrixCPU } from './shader/recurrenceMath';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { SculptureView, drawSections } from './sculpture/sculptureView';
import type { ViewInput } from './sculpture/sculptureView';
import type { SculptMode } from './state/config';
import { toSTL } from './sculpture/exportMesh';
import { buildSculpturePanel } from './ui/sculpturePanel';
import { buildMaterialTimeline } from './ui/materialTimeline';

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
 *
 * Phase 5 studio (StudioLayer) reads the xyz + mask of either pipeline and
 * derives fields, matrices, surfaces and shadows from it without modifying it:
 *    geometry   Phase 1–4 as is
 *    shader     density field / recurrence matrix / contour
 *    surface    relief / crease / perforation (fragment mask)
 *    projection shadows of a solid on receiver planes (light ≠ camera)
 * A comparison view runs the same pipeline (GeometryPipeline) on input B/C/D.
 *
 * Phase 6 sculpture studio (SculptureView) turns the same xyz + encoding into
 * solid meshes in a worker (volume → voxel / isosurface, strata, subtraction,
 * relief / crease geometry). The displayed mesh is the exported mesh.
 */
export function startApp(root: HTMLElement): void {
  const store = new Store(SAMPLES[0].text, defaultConfig());

  // ── layout skeleton ──
  const left = h('aside', { class: 'panel left' });
  const right = h('aside', { class: 'panel right' });
  const rightTransform = h('div', { class: 'modebox' });
  const rightHyper = h('div', { class: 'modebox' });
  const rightCommon = h('div', { class: 'modebox' });
  const rightStudio = h('div', { class: 'modebox' });
  const rightSculpt = h('div', { class: 'modebox' });
  right.append(rightSculpt, rightStudio, rightTransform, rightHyper, rightCommon);
  const canvas = h('canvas', { class: 'view' });
  const hudTop = h('div', { class: 'hud top' });
  const hudSel = h('div', { class: 'hud bottom' });
  const inspector = h('div', { class: 'inspector' });
  const splitLabelA = h('div', { class: 'splitlabel a' });
  const splitLabelB = h('div', { class: 'splitlabel b' });
  const splitLine = h('div', { class: 'splitline' });
  const sectionCanvas = h('canvas', { class: 'sections2d', width: '520', height: '520', title: 'geometric sections (click to enlarge)' });
  sectionCanvas.addEventListener('click', () => sectionCanvas.classList.toggle('large'));
  const stage = h('main', { class: 'stage' }, canvas, splitLine, splitLabelA, splitLabelB, hudTop, hudSel, inspector, sectionCanvas);
  const modeSwitch = segmented<LabMode>({
    label: '',
    options: [
      { value: 'transform3d', label: '1–3 · 3D transform' },
      { value: 'hyper4d', label: '4 · 4D projection' },
    ],
    get: () => store.config.mode,
    set: (v) => store.update('mode', (c) => (c.mode = v)),
  });
  const studioSwitch = segmented<StudioMode>({
    label: '',
    options: [
      { value: 'geometry', label: 'geometry' },
      { value: 'shader', label: 'shader' },
      { value: 'surface', label: 'surface' },
      { value: 'projection', label: 'projection' },
      { value: 'sculpture', label: 'sculpture' },
    ],
    get: () => store.config.studio.mode,
    set: (v) => store.update('studio', (c) => (c.studio.mode = v)),
  });
  studioSwitch.el.classList.add('studioswitch');
  const header = h(
    'header',
    { class: 'bar' },
    h('span', { class: 'title' }, 'f(r,o)m'),
    h('span', { class: 'sub' }, 'text → encoding → space → transformation → observation'),
    h('span', { class: 'grow' }),
    studioSwitch.el,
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
  const webgl = createWebGLRenderer(canvas);
  const renderer = new SculptureRenderer(webgl);
  const caps = detectCapabilities(webgl);
  const studio = new StudioLayer(webgl, caps, renderer.scene, renderer.root);
  const observer = new Observer(canvas);
  /** Camera of the second view when camera sync is off. */
  const observer2 = new Observer(canvas);
  observer2.controls.enabled = false;
  const hyper = new HyperEngine();
  // comparison view (created on first use)
  let second: { pipe: GeometryPipeline; sculpture: SculptureRenderer; studio: StudioLayer | null; colors: Float32Array } | null = null;
  let p5Dirty = true;
  let secondTextDirty = true;
  let reframe = false;
  let surfacePlaying = false;
  let surfaceDir: 1 | -1 = 1;
  const S = () => store.config.studio;
  const comparing = () => S().input.compare;
  const inputSettings = () => S().input;
  const resolveKind = (k: InputKind) => resolveInput(k, store.text, inputSettings());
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
  observer2.onChange = () => (dirty = true);
  // With split view and independent cameras, a drag/wheel steers the camera of the half it starts in.
  const routePointer = (e: PointerEvent | WheelEvent) => {
    if (!comparing() || S().input.syncCamera) {
      observer.controls.enabled = true;
      observer2.controls.enabled = false;
      return;
    }
    const r = canvas.getBoundingClientRect();
    const right = e.clientX - r.left > r.width / 2;
    observer.controls.enabled = !right;
    observer2.controls.enabled = right;
  };
  stage.addEventListener('pointerdown', routePointer, true);
  stage.addEventListener('wheel', routePointer, true);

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
    renderAll();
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
  const studioPanel = buildStudioPanel(rightStudio, store, {
    unitCount: () => enc.count,
    lockFieldReference: () => {
      if (!StudioLayer.sourceOf(S())) return;
      const m = studio.field.readMax();
      store.update('field', (c) => {
        c.studio.field.normalization = 'fixed';
        c.studio.field.reference = Math.max(1e-6, +m.toPrecision(6));
      });
      flash(`fixed reference = ${m.toPrecision(6)} (current field maximum)`);
    },
    measureDifference: () => measureDifference(),
    exportFieldPNG: () => exportFieldPNG(),
    fullMatrix: () =>
      store.update('field', (c) => {
        c.studio.recurrence.i0 = 0;
        c.studio.recurrence.j0 = 0;
        c.studio.recurrence.span = 0;
      }),
  });
  const surfaceTransport = buildSurfaceTransport(store, {
    toggle: () => {
      if (!surfacePlaying && S().progress >= 1 && surfaceDir > 0) S().progress = 0;
      surfacePlaying = !surfacePlaying;
      surfaceTransport.setPlaying(surfacePlaying);
    },
    snapshot: () => exportPNG(),
    setProgress: (v) => setProgress(v),
  });
  bottom.append(timeline.el, hyperTransport.el, surfaceTransport.el);

  /** Transformation progress of surfaces: only a uniform changes (no field recomputation). */
  const setProgress = (v: number) => {
    S().progress = Math.min(1, Math.max(0, v));
    studio.setProgress(S().progress);
    second?.studio?.setProgress(S().progress);
    surfaceTransport.refresh();
    dirty = true;
  };

  const usesSurface = () => S().mode === 'surface' || (S().mode === 'projection' && S().shadow.target !== 'geometry');

  // ── Phase 6: sculpture studio ──
  const isSculpt = () => S().mode === 'sculpture';
  const SC = () => store.config.sculpture;
  let viewA: SculptureView | null = null;
  let viewB: SculptureView | null = null;
  let sculptPlaying = false;
  let sculptReframe = false;
  let lastFitRadius = 0;
  const modeB = (): SculptMode => { const m = SC().compare.mode; return m === 'same' ? SC().mode : m; };
  const ensureViewA = () => {
    if (!viewA) {
      viewA = new SculptureView('A', webgl, renderer.scene, renderer.root);
      viewA.onUpdate = () => onSculptResult('A');
    }
    return viewA;
  };
  const ensureViewB = () => {
    const sc = ensureSecond();
    if (!viewB) {
      viewB = new SculptureView('B', webgl, sc.sculpture.scene, sc.sculpture.root);
      viewB.onUpdate = () => onSculptResult('B');
    }
    return viewB;
  };
  const releaseViewB = () => {
    viewB?.dispose();
    viewB = null;
    second?.sculpture.root && (second.sculpture.root.visible = true);
  };
  const inputA = (): ViewInput => ({ enc, pos: shown(), mask: shownMask() });
  const inputB = (): ViewInput =>
    SC().compare.input === 'primary' || !second ? inputA() : { enc: second.pipe.enc, pos: second.pipe.pos, mask: second.pipe.mask };
  /** Shared normalization basis / lattice for the comparison view (volume modes). */
  const sharedB = () => {
    const a = viewA?.result;
    if (!S().input.syncNormalization || !a || !a.domain) return null;
    const vol = (m: SculptMode) => m === 'voxel' || m === 'isosurface' || (m === 'subtraction' && SC().subtraction.kind === 'volume');
    if (!vol(a.mode) || !vol(modeB())) return null;
    return { domain: a.domain, reference: a.reference };
  };
  const scheduleSculpt = (force = false) => {
    if (!isSculpt()) return;
    ensureViewA().schedule(store.config, SC().mode, inputA(), null, sculptPlaying, force);
    if (comparing()) ensureViewB().schedule(store.config, modeB(), inputB(), sharedB(), sculptPlaying, force);
  };
  const applySculpt = () => {
    const on = isSculpt();
    viewA?.apply(store.config, SC().mode, on);
    viewB?.apply(store.config, modeB(), on && comparing());
    updateSectionCanvas();
    updateSculptInspector();
    if (on) updateHud();
    dirty = true;
  };
  const onSculptResult = (which: 'A' | 'B') => {
    if (which === 'A' && comparing() && isSculpt()) ensureViewB().schedule(store.config, modeB(), inputB(), sharedB(), sculptPlaying);
    applySculpt();
    if (which === 'A') sculptPanel.setValidation();
    // refit when the object changed scale a lot (e.g. exploded / separated layers), if auto-fit is on
    if (which === 'A' && viewA?.result && viewA.result.stats.faces > 0 && store.config.observation.autoFit && !sculptPlaying) {
      const rad = viewA.layer.bounds().radius;
      if (lastFitRadius > 0 && (rad > lastFitRadius * 1.8 || rad < lastFitRadius * 0.4)) sculptReframe = true;
    }
    if (sculptReframe && which === 'A' && viewA?.result && viewA.result.stats.faces > 0) {
      sculptReframe = false;
      lastFitRadius = viewA.layer.bounds().radius;
      fitBounds();
      observer.fit();
      observer2.setPose(observer.getPose());
    }
  };
  const updateSectionCanvas = () => {
    const sec = viewA?.sections ?? [];
    const on = isSculpt() && sec.length > 0;
    sectionCanvas.style.display = on ? '' : 'none';
    if (on) drawSections(sectionCanvas, sec, viewA!.layer.bounds().radius, SC().render.background !== 'white');
  };
  const updateSculptInspector = () => {
    if (!isSculpt()) return;
    inspector.style.display = '';
    const col = inspector.classList.contains('collapsed');
    let text = viewA ? viewA.inspector(col, comparing() ? 'A' : '') : '▸ GEOMETRY INSPECTOR';
    if (!col && comparing() && viewB) text += '\n\n' + viewB.inspector(false, `B · ${modeB()}`).split('\n').slice(1).join('\n');
    inspector.textContent = text;
  };
  const download = (data: BlobPart, name: string, type: string) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const exportName = (ext: string) => {
    const r = viewA?.result;
    return `sculpture-${r?.mode ?? 'none'}-${textHash(store.text)}-${viewA?.job?.resolution ?? 0}.${ext}`;
  };
  const sculptMesh = () => {
    const r = viewA?.result;
    if (!r || r.stats.faces === 0) {
      flash('no mesh to export');
      return null;
    }
    if (viewA!.isPreview) flash('exporting a preview build — wait for the final resolution for full detail');
    return r;
  };
  const sculptPanel = buildSculpturePanel(rightSculpt, store, {
    lockReference: () => {
      const r = viewA?.result;
      if (!r || r.rawMax === null) return flash('no volume field (voxel / isosurface / subtracted volume only)');
      store.update('sculpt', (c) => {
        c.sculpture.volume.normalization = 'fixed';
        c.sculpture.volume.reference = Math.max(1e-6, +r.rawMax!.toPrecision(6));
      });
      flash(`fixed reference = ${r.rawMax.toPrecision(6)} (current raw maximum)`);
    },
    exportSTL: () => {
      const r = sculptMesh();
      if (r) download(toSTL(r.mesh, `f(r,o)m ${r.mode} ${textHash(store.text)}`), exportName('stl'), 'model/stl');
    },
    exportGLB: () => {
      const r = sculptMesh();
      if (!r) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(r.mesh.positions, 3));
      g.setIndex(new THREE.BufferAttribute(r.mesh.indices, 1));
      if (r.normals) g.setAttribute('normal', new THREE.BufferAttribute(r.normals, 3));
      else g.computeVertexNormals();
      const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.9, metalness: 0 }));
      m.name = `f(r,o)m ${r.mode}`;
      new GLTFExporter().parse(
        m,
        (out) => {
          download(out as ArrayBuffer, exportName('glb'), 'model/gltf-binary');
          g.dispose();
          (m.material as THREE.Material).dispose();
        },
        (err) => flash(`GLB export failed: ${String(err)}`),
        { binary: true },
      );
    },
    saveSections: () => {
      const sec = viewA?.sections ?? [];
      if (!sec.length) return flash('no sections: choose the section observation (or the section sweep)');
      const cv = document.createElement('canvas');
      cv.width = cv.height = 2048;
      drawSections(cv, sec, viewA!.layer.bounds().radius, SC().render.background !== 'white');
      const a = document.createElement('a');
      a.href = cv.toDataURL('image/png');
      a.download = `sections-${SC().section.axis}-${textHash(store.text)}.png`;
      a.click();
    },
    validation: () => viewA?.validation() ?? null,
  });
  const setSculptT = (t: number) => {
    SC().timeline.t = Math.min(1, Math.max(0, t));
    materialTimeline.refresh();
    scheduleSculpt();
    applySculpt();
  };
  const setSculptPlaying = (on: boolean) => {
    sculptPlaying = on;
    materialTimeline.setPlaying(on);
    if (!on) scheduleSculpt();
  };
  const materialTimeline = buildMaterialTimeline(store, {
    toggle: () => {
      const tl = SC().timeline;
      if (!sculptPlaying && tl.loop === 'once' && ((tl.direction > 0 && tl.t >= 1) || (tl.direction < 0 && tl.t <= 0))) tl.t = tl.direction > 0 ? 0 : 1;
      setSculptPlaying(!sculptPlaying);
    },
    reverse: () => {
      SC().timeline.direction = SC().timeline.direction > 0 ? -1 : 1;
      materialTimeline.refresh();
    },
    setT: (t) => setSculptT(t),
    snapshot: () => exportPNG(),
  });
  bottom.append(materialTimeline.el);

  // ── Phase 5: comparison view ──
  const ensureSecond = () => {
    if (!second) second = { pipe: new GeometryPipeline(), sculpture: new SculptureRenderer(webgl), studio: null, colors: new Float32Array(0) };
    if (!second.studio) second.studio = new StudioLayer(webgl, caps, second.sculpture.scene, second.sculpture.root);
    return second;
  };
  const releaseSecond = () => {
    if (!second?.studio) return;
    second.studio.dispose();
    second.studio = null;
  };

  /** Shared normalization basis for the second view (primary statistics / field maximum). */
  const fieldOverride = (): FieldOverride | null => {
    if (!S().input.syncNormalization) return null;
    const src = StudioLayer.sourceOf(S());
    if (!src) return null;
    return {
      domain: src === 'density' && S().field.bounds === 'auto' ? { ...studio.domain } : null,
      reference: S().field.normalization === 'auto' ? studio.field.readMax() : null,
    };
  };

  const updateSecond = () => {
    const sc = ensureSecond();
    const c = store.config;
    if (secondTextDirty) {
      if (sc.pipe.setText(resolveKind(S().input.secondary), c.encoding.n)) {
        sc.sculpture.setTopology(sc.pipe.enc.count, sc.pipe.enc.prev);
        sc.colors = new Float32Array(sc.pipe.enc.count * 3);
      }
      sc.pipe.structures(c);
      secondTextDirty = false;
    }
    sc.pipe.normalize(c, S().input.syncNormalization ? hyper.ownStats : null);
    sc.pipe.frame(c, store.compareDefaultOrder ? DEFAULT_ORDER : c.hyper.rotation.order);
    sc.sculpture.setPositions(sc.pipe.pos);
    sc.sculpture.setMask(sc.pipe.mask);
    const r = c.rendering;
    sc.sculpture.setMode(r.mode);
    sc.sculpture.setStyle(r.pointSize, r.pointOpacity, r.lineOpacity);
    const res = sc.pipe.result;
    const hidden = isHyper() && res ? { hidden: sc.pipe.hyper.proj.hidden, hiddenCount: (res.excluded.length === 2 ? 2 : 1) as 1 | 2, mask: sc.pipe.mask } : null;
    computeColors(r.color, r.palette, sc.pipe.enc, sc.colors, hidden);
    sc.sculpture.setColors(sc.colors);
    sc.studio!.update(c, { enc: sc.pipe.enc, pos: sc.pipe.pos, mask: sc.pipe.mask }, fieldOverride());
  };

  const inputLabel = (k: InputKind, e: EncodedText) => {
    const name = { A: 'A original', B: `B shuffle · seed ${S().input.shuffleSeed}`, C: 'C other text', D: `D ${S().input.artificial.pattern}` }[k];
    return `${name} · ${e.count} units · ${e.distinct.length} distinct`;
  };

  const updateSplitUI = () => {
    const on = comparing();
    splitLabelA.style.display = splitLabelB.style.display = splitLine.style.display = on ? '' : 'none';
    splitLabelA.textContent = inputLabel(S().input.primary, enc);
    if (on && second) splitLabelB.textContent = `${inputLabel(S().input.secondary, second.pipe.enc)}${S().input.syncCamera ? '' : ' · own camera'}${S().input.syncNormalization ? ' · shared basis' : ' · own basis'}`;
  };

  /** Render one or two views (scissor halves of the same canvas). */
  function renderAll(): void {
    const w = canvas.width;
    const hgt = canvas.height;
    const pr = webgl.getPixelRatio();
    if (!comparing() || !second) {
      webgl.setScissorTest(false);
      webgl.setViewport(0, 0, w / pr, hgt / pr);
      renderer.render(observer.camera);
      return;
    }
    const half = Math.floor(w / 2 / pr);
    const full = w / pr;
    webgl.setScissorTest(true);
    webgl.setViewport(0, 0, half, hgt / pr);
    webgl.setScissor(0, 0, half, hgt / pr);
    renderer.render(observer.camera);
    webgl.setViewport(half, 0, full - half, hgt / pr);
    webgl.setScissor(half, 0, full - half, hgt / pr);
    second.sculpture.render(S().input.syncCamera ? observer.camera : observer2.camera);
    webgl.setScissorTest(false);
    webgl.setViewport(0, 0, full, hgt / pr);
  }

  const measureDifference = (): string => {
    if (!comparing() || !second?.studio) return 'enable split view comparison first';
    if (!StudioLayer.sourceOf(S())) return 'the current mode uses no field (shader / surface modes)';
    const a = studio.field.readTone();
    const b = second.studio.field.readTone();
    if (a.length !== b.length) return 'field resolutions differ';
    let sum = 0;
    let max = 0;
    let sa = 0;
    let sb = 0;
    for (let i = 0; i < a.length; i++) {
      const d = Math.abs(a[i] - b[i]);
      sum += d;
      if (d > max) max = d;
      sa += a[i];
      sb += b[i];
    }
    return `mean |Δ| ${(sum / a.length).toFixed(5)} · max |Δ| ${max.toFixed(4)} · mean A ${(sa / a.length).toFixed(4)} · B ${(sb / b.length).toFixed(4)} · ${Math.round(Math.sqrt(a.length))}² px`;
  };

  const exportFieldPNG = () => {
    if (!StudioLayer.sourceOf(S())) return;
    const v = studio.field.readTone();
    const res = studio.field.res;
    const cv = document.createElement('canvas');
    cv.width = cv.height = res;
    const ctx = cv.getContext('2d')!;
    const img = ctx.createImageData(res, res);
    const inv = S().field.invert;
    for (let y = 0; y < res; y++)
      for (let x = 0; x < res; x++) {
        const g = Math.round(255 * Math.min(1, Math.max(0, inv ? 1 - v[y * res + x] : v[y * res + x])));
        const o = 4 * ((res - 1 - y) * res + x);
        img.data[o] = img.data[o + 1] = img.data[o + 2] = g;
        img.data[o + 3] = 255;
      }
    ctx.putImageData(img, 0, 0);
    const a = document.createElement('a');
    a.href = cv.toDataURL('image/png');
    a.download = `field-${StudioLayer.sourceOf(S())}-${textHash(store.text)}-${res}.png`;
    a.click();
  };

  /** Recompute Phase 5 layers of both views (called from the frame loop when dirty). */
  const updatePhase5 = () => {
    studio.update(store.config, { enc, pos: shown(), mask: shownMask() });
    if (comparing()) updateSecond();
    updateSplitUI();
    if (reframe) {
      reframe = false;
      fitBounds();
      const m = S().mode;
      if (m === 'geometry') {
        if (!cameraLocked) observer.fit();
      } else if (!cameraLocked) {
        observer.setView(m === 'shader' ? 'front' : 'iso');
        observer2.setPose(observer.getPose());
      }
    }
    p5Dirty = false;
    dirty = true;
    if (isSculpt()) {
      scheduleSculpt();
      applySculpt();
    }
    updateHud();
  };

  let primaryText = '';
  // ── Phase 1–3 computation ──
  const recomputeEncoding = () => {
    enc = encodeText(resolveKind(S().input.primary), store.config.encoding);
    primaryText = enc.raw;
    secondTextDirty = true;
    p5Dirty = true;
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
    secondTextDirty = true;
  };

  const interpolate = () => {
    const tr = store.config.transformation;
    interpolatePositions(fromPos, toPos, tr.t, curPos, getEasing(tr.easing));
    renderer.setPositions(curPos);
    renderer.setMask(null);
    const v = verifyTransformation(enc.count, fromPos, toPos, curPos);
    timeline.setVerification(`units ${enc.count} → ${v.units} · index preserved ${v.ok ? '✓' : '✗'}`, v.ok);
    dirty = true;
    p5Dirty = true;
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
    p5Dirty = true;
  };

  const applyColors = () => {
    const r = store.config.rendering;
    const hidden = isHyper() && hyperResult
      ? { hidden: hyper.proj.hidden, hiddenCount: (hyperResult.excluded.length === 2 ? 2 : 1) as 1 | 2, mask: shownMask() }
      : null;
    computeColors(r.color, r.palette, enc, colors, hidden);
    renderer.setColors(colors);
    dirty = true;
    p5Dirty = true;
  };

  const applyRendering = () => {
    const r = store.config.rendering;
    renderer.setMode(r.mode);
    renderer.setStyle(r.pointSize, r.pointOpacity, r.lineOpacity);
    applyColors();
  };

  /** Camera framing bounds for the current mode (excluded points ignored). */
  const fitBounds = () => {
    if (isSculpt()) {
      const b = viewA?.result ? viewA.layer.bounds() : studio.bounds(S());
      observer.setBounds(b);
      observer2.setBounds(b);
      updateAxes();
      return;
    }
    if (S().mode !== 'geometry') {
      observer.setBounds(studio.bounds(S()));
      observer2.setBounds(studio.bounds(S()));
      updateAxes();
      return;
    }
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
    const lock = isHyper() && store.config.hyper.projection.kind === '4d-2d' && (S().mode === 'geometry' || S().mode === 'shader');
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
    inspector.classList.toggle('sculpt', isSculpt());
    if (isSculpt()) {
      updateSculptInspector();
      return;
    }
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
    if (isSculpt()) {
      const t = SC().timeline;
      hudTop.textContent += `\nSCULPTURE · ${SC().mode} · ${SC().observation} · t ${(t.t * 100).toFixed(1)}%${viewA?.client.working ? ' · building…' : ''}${viewA?.isPreview ? ' · preview' : ''}\n${viewA?.layer.info ?? ''}`;
    } else if (S().mode !== 'geometry') {
      const r = canvas.getBoundingClientRect();
      const agg = studio.displayAggregation(observer.camera, comparing() ? r.width / 2 : r.width, r.height);
      hudTop.textContent += `\n${S().mode.toUpperCase()} · ${studio.info}${agg ? `\n${agg}` : ''}\n${describeCapabilities(caps)}`;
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
    const surf = usesSurface();
    const sc = isSculpt();
    timeline.el.style.display = hy || surf || sc ? 'none' : '';
    hyperTransport.el.style.display = hy && !surf && !sc ? '' : 'none';
    surfaceTransport.el.style.display = surf ? '' : 'none';
    materialTimeline.el.style.display = sc ? '' : 'none';
    rightSculpt.style.display = sc ? '' : 'none';
    sculptPanel.refresh();
    materialTimeline.refresh();
    if (!sc) {
      sectionCanvas.style.display = 'none';
      if (sculptPlaying) setSculptPlaying(false);
    }
    modeSwitch.refresh();
    studioSwitch.refresh();
    studioPanel.refresh();
    surfaceTransport.refresh();
    updateSplitUI();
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
    p5Dirty = true;
    updateInspector();
    updateHud();
  };

  function applyAll(fromFile: boolean): void {
    surfacePlaying = false;
    surfaceTransport.setPlaying(false);
    sculptPlaying = false;
    materialTimeline.setPlaying(false);
    sculptReframe = true;
    if (!comparing()) {
      releaseViewB();
      releaseSecond();
    }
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
    studioPanel.refresh();
    resize();
    if (!fromFile || !store.config.observation.camera) reframe = true;
    updatePhase5();
    if (fromFile && store.config.observation.camera) {
      fitBounds();
      observer.setPose(store.config.observation.camera);
      sculptReframe = false;
    }
    sculptPanel.refresh();
    scheduleSculpt(true);
    applySculpt();
    observer2.setPose(observer.getPose());
    timeline.refresh();
    hyperTransport.refresh();
    redrawNormPlot();
    select(-1, 'table');
  }

  store.subscribe((scopes: Set<ChangeScope>) => {
    const has = (s: ChangeScope) => scopes.has(s) || scopes.has('all');
    const autoFit = store.config.observation.autoFit;
    if (has('input')) {
      if (resolveKind(S().input.primary) !== primaryText) scopes.add('encoding');
      secondTextDirty = true;
      p5Dirty = true;
      if (!comparing()) {
        releaseViewB();
        releaseSecond();
      }
      if (!S().input.syncCamera) observer2.setPose(observer.getPose());
      resize();
    }
    if (has('studio')) {
      showModeUI();
      applyCameraConstraints();
      if (!usesSurface() && surfacePlaying) {
        surfacePlaying = false;
        surfaceTransport.setPlaying(false);
      }
      reframe = true;
      p5Dirty = true;
      if (isSculpt()) sculptReframe = true;
      else applySculpt();
      updateInspector();
    }
    if (has('field') || has('surface') || has('shadow')) p5Dirty = true;
    if (has('sculpt')) {
      if (isSculpt() && viewA?.result && viewA.result.mode !== SC().mode) sculptReframe = true;
      scheduleSculpt();
      applySculpt();
      studioPanel.refresh();
    }
    if (has('sculptView') || has('sculptRender')) applySculpt();
    if (has('sculpt') || has('sculptView') || has('sculptRender') || has('studio')) {
      sculptPanel.refresh();
      materialTimeline.refresh();
    }
    if (has('studio') || has('field') || has('surface') || has('shadow') || has('input')) studioPanel.refresh();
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
    if (has('text') || has('encoding') || has('structure') || has('mapping') || has('hyperNorm')) secondTextDirty = true;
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
    if (S().mode !== 'geometry') return;
    const full = canvas.getBoundingClientRect();
    if (comparing() && e.clientX - full.left > full.width / 2) return;
    const rect = comparing() ? new DOMRect(full.left, full.top, full.width / 2, full.height) : full;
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
  function resize(): void {
    const r = stage.getBoundingClientRect();
    webgl.setSize(r.width, r.height, false);
    const w = comparing() ? r.width / 2 : r.width;
    observer.resize(w, r.height);
    observer2.resize(w, r.height);
    dirty = true;
    inspectorDirty = true;
  }
  new ResizeObserver(resize).observe(stage);
  new ResizeObserver(redrawNormPlot).observe(normCanvas);

  // ── keyboard ──
  window.addEventListener('keydown', (e) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT') return;
    if (e.code === 'Space') {
      e.preventDefault();
      if (isSculpt()) {
        materialTimeline.el.querySelector<HTMLButtonElement>('.tl-transport button:nth-child(2)')?.click();
      } else if (usesSurface()) {
        surfaceTransport.toggle();
      } else if (isHyper()) {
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
    if (surfacePlaying) {
      const next = advancePlayback({ t: S().progress, playing: true, direction: surfaceDir, loop: 'pingpong', speed: 1 }, dt);
      surfaceDir = next.direction;
      setProgress(next.t);
    }
    if (sculptPlaying && isSculpt()) {
      const tl = SC().timeline;
      const next = advancePlayback({ t: tl.t, playing: true, direction: tl.direction, loop: tl.loop, speed: tl.speed }, dt);
      tl.direction = next.direction;
      setSculptT(next.t);
      if (!next.playing) setSculptPlaying(false);
    }
    if (p5Dirty) updatePhase5();
    if (dirty) {
      renderAll();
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

  // Verification hook (only with ?debug in the URL): read-backs for automated checks.
  if (new URLSearchParams(location.search).has('debug')) {
    (window as unknown as Record<string, unknown>).__fromLab = {
      store,
      studio,
      caps,
      webgl,
      observer,
      get second() {
        return second;
      },
      enc: () => enc,
      shown: () => shown(),
      get viewA() {
        return viewA;
      },
      get viewB() {
        return viewB;
      },
      setSculptT: (t: number) => setSculptT(t),
      flush: () => {
        store.flush();
        updatePhase5();
        renderAll();
      },
      render: () => renderAll(),
      math: { densityCPU, matrixCPU, autoDomain, fullWindow },
      /** Same path as "load experiment": serialize → parse → applyAll(true). */
      roundTrip: () => {
        store.config.observation.camera = observer.getPose();
        const loaded = parseExperiment(serializeExperiment(store.text, store.config, true));
        store.text = loaded.text ?? store.text;
        store.config = loaded.config;
        applyAll(true);
        store.flush();
        updatePhase5();
        renderAll();
      },
    };
  }

  resize();
  applyAll(false);
  requestAnimationFrame(frame);
}
