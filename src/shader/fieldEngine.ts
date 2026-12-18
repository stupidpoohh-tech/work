import * as THREE from 'three';
import type { EncodedText } from '../encoding/types';
import type { GpuCapabilities } from './capabilities';
import { BLUR_FRAG, FULLSCREEN_VERT, RECURRENCE_RT_FRAG, REDUCE_FRAG, SPLAT_FRAG, SPLAT_VERT, TONE_FRAG } from './glsl';
import { densityCPU, maxOf, planeAxes, toneValue } from './fieldMath';
import type { DensityParams, FieldDomain, ToneParams } from './fieldMath';
import { matrixCPU } from './recurrenceMath';
import type { MatrixWindow, RecurrenceParams } from './recurrenceMath';

const RELATION_ID = { full: 0, previous: 1, interval: 2, ngram: 3 } as const;
const DATA_WIDTH = 2048;

export type FieldPath = 'gpu' | 'cpu';

/**
 * Field engine: turns geometry or the encoding into a numeric field.
 *
 *   raw   accumulated density, or recurrence-matrix block means
 *   max   1×1 texture, GPU max reduction of raw (no CPU read-back)
 *   tone  normalized field in [0,1] (fieldMath.toneValue)
 *   smooth  Gaussian-smoothed tone (input of Relief / Perforation)
 *
 * GPU path: float render targets. CPU path (fallback when float targets are
 * unavailable or the kernel exceeds the GPU point-size limit): the same
 * formulas computed on the CPU and uploaded as half-float textures.
 * All targets are owned here and released by dispose() / on resize.
 */
export class FieldEngine {
  readonly renderer: THREE.WebGLRenderer;
  readonly caps: GpuCapabilities;
  res = 0;
  path: FieldPath = 'gpu';
  pathReason = '';
  private raw: THREE.WebGLRenderTarget | null = null;
  private reduce: THREE.WebGLRenderTarget[] = [];
  private toneRT: THREE.WebGLRenderTarget | null = null;
  private blurA: THREE.WebGLRenderTarget | null = null;
  private blurB: THREE.WebGLRenderTarget | null = null;
  private cpuTone: THREE.DataTexture | null = null;
  private cpuSmooth: THREE.DataTexture | null = null;
  private cpuRaw: Float32Array = new Float32Array(0);
  private cpuMax = 0;
  /** Encoding data texture (S, prev) for the recurrence shader. */
  private dataTex: THREE.DataTexture | null = null;
  private dataCount = 0;
  private dataEnc: EncodedText | null = null;

  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quadScene = new THREE.Scene();
  private quad: THREE.Mesh;
  private splatScene = new THREE.Scene();
  private splatGeo = new THREE.BufferGeometry();
  private splatPos = new THREE.BufferAttribute(new Float32Array(3), 3);
  private splatMask = new THREE.BufferAttribute(new Float32Array(1), 1);
  private splatMat: THREE.ShaderMaterial;
  private recMat: THREE.ShaderMaterial;
  private reduceMat: THREE.ShaderMaterial;
  private toneMat: THREE.ShaderMaterial;
  private blurMat: THREE.ShaderMaterial;
  lastKind: 'density' | 'recurrence' = 'density';

  constructor(renderer: THREE.WebGLRenderer, caps: GpuCapabilities) {
    this.renderer = renderer;
    this.caps = caps;
    const quadGeo = new THREE.PlaneGeometry(1, 1);
    const mk = (frag: string, uniforms: Record<string, THREE.IUniform>) =>
      new THREE.ShaderMaterial({ vertexShader: FULLSCREEN_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });
    this.recMat = mk(RECURRENCE_RT_FRAG, {
      tData: { value: null }, uDataWidth: { value: DATA_WIDTH }, uCount: { value: 0 }, uRelation: { value: 0 },
      uInterval: { value: new THREE.Vector2(1, 1e9) }, uNgram: { value: 2 }, uWindow: { value: new THREE.Vector3() }, uRes: { value: 1 },
    });
    this.reduceMat = mk(REDUCE_FRAG, { tIn: { value: null }, uInSize: { value: new THREE.Vector2() } });
    this.toneMat = mk(TONE_FRAG, {
      tRaw: { value: null }, tMax: { value: null }, uAuto: { value: 1 }, uLog: { value: 0 }, uReference: { value: 1 },
      uExposure: { value: 0 }, uContrast: { value: 1 }, uThreshold: { value: 0 },
    });
    this.blurMat = mk(BLUR_FRAG, { tIn: { value: null }, uDir: { value: new THREE.Vector2(1, 0) }, uSigma: { value: 0 }, uSize: { value: new THREE.Vector2() } });
    this.quad = new THREE.Mesh(quadGeo, this.toneMat);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);

    this.splatMat = new THREE.ShaderMaterial({
      vertexShader: SPLAT_VERT,
      fragmentShader: SPLAT_FRAG,
      uniforms: {
        uAxisA: { value: new THREE.Vector3(1, 0, 0) }, uAxisB: { value: new THREE.Vector3(0, 1, 0) },
        uDomain: { value: new THREE.Vector3(0, 0, 1) }, uRes: { value: 1 }, uH: { value: 1 }, uStrength: { value: 1 },
      },
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneFactor,
      depthTest: false,
      depthWrite: false,
      transparent: true,
    });
    this.splatGeo.setAttribute('position', this.splatPos);
    this.splatGeo.setAttribute('aMask', this.splatMask);
    const pts = new THREE.Points(this.splatGeo, this.splatMat);
    pts.frustumCulled = false;
    this.splatScene.add(pts);
  }

  private targetType(): THREE.TextureDataType {
    return this.caps.floatBlend ? THREE.FloatType : THREE.HalfFloatType;
  }

  /** (Re)allocate targets for a resolution. Old targets are disposed. */
  setResolution(res: number): void {
    res = Math.max(16, Math.min(this.caps.maxTextureSize, Math.floor(res)));
    if (res === this.res) return;
    this.disposeTargets();
    this.res = res;
    this.cpuRaw = new Float32Array(res * res);
    if (!this.caps.floatTargets) return;
    const opts = (filter: THREE.MagnificationTextureFilter, type: THREE.TextureDataType): THREE.RenderTargetOptions => ({
      type, format: THREE.RGBAFormat, minFilter: filter, magFilter: filter, depthBuffer: false, generateMipmaps: false,
    });
    this.raw = new THREE.WebGLRenderTarget(res, res, opts(THREE.NearestFilter, this.targetType()));
    let s = res;
    while (s > 1) {
      s = Math.ceil(s / 2);
      this.reduce.push(new THREE.WebGLRenderTarget(s, s, opts(THREE.NearestFilter, this.targetType())));
    }
    this.toneRT = new THREE.WebGLRenderTarget(res, res, opts(THREE.LinearFilter, THREE.HalfFloatType));
    this.blurA = new THREE.WebGLRenderTarget(res, res, opts(THREE.LinearFilter, THREE.HalfFloatType));
    this.blurB = new THREE.WebGLRenderTarget(res, res, opts(THREE.LinearFilter, THREE.HalfFloatType));
  }

  private runQuad(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget): void {
    this.quad.material = mat;
    const prev = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.camera);
    this.renderer.setRenderTarget(prev);
  }

  /** Accumulate density of the masked points into the raw field. */
  density(pos: Float32Array, mask: Uint8Array | null, count: number, plane: 'XY' | 'XZ' | 'ZY', dom: FieldDomain, p: DensityParams): void {
    this.lastKind = 'density';
    this.setResolution(p.resolution);
    const h = p.radius * this.res;
    const fits = 2 * Math.ceil(h) + 2 <= this.caps.maxPointSize;
    if (!this.caps.floatTargets || !fits) {
      this.path = 'cpu';
      this.pathReason = !this.caps.floatTargets ? 'float render targets unavailable' : `kernel ${Math.ceil(2 * h + 2)}px > GPU point limit ${this.caps.maxPointSize}px`;
      densityCPU(pos, mask, count, plane, dom, { ...p, resolution: this.res }, this.cpuRaw);
      this.cpuMax = maxOf(this.cpuRaw);
      return;
    }
    this.path = 'gpu';
    this.pathReason = '';
    if (this.splatPos.count !== Math.max(1, count)) {
      this.splatPos = new THREE.BufferAttribute(new Float32Array(Math.max(1, count) * 3), 3);
      this.splatMask = new THREE.BufferAttribute(new Float32Array(Math.max(1, count)), 1);
      this.splatPos.setUsage(THREE.DynamicDrawUsage);
      this.splatMask.setUsage(THREE.DynamicDrawUsage);
      this.splatGeo.setAttribute('position', this.splatPos);
      this.splatGeo.setAttribute('aMask', this.splatMask);
    }
    (this.splatPos.array as Float32Array).set(pos.subarray(0, count * 3));
    const m = this.splatMask.array as Float32Array;
    for (let i = 0; i < count; i++) m[i] = mask ? mask[i] : 1;
    this.splatPos.needsUpdate = true;
    this.splatMask.needsUpdate = true;
    this.splatGeo.setDrawRange(0, count);
    const [ia, ib] = planeAxes(plane);
    const u = this.splatMat.uniforms;
    (u.uAxisA.value as THREE.Vector3).set(ia === 0 ? 1 : 0, ia === 1 ? 1 : 0, ia === 2 ? 1 : 0);
    (u.uAxisB.value as THREE.Vector3).set(ib === 0 ? 1 : 0, ib === 1 ? 1 : 0, ib === 2 ? 1 : 0);
    (u.uDomain.value as THREE.Vector3).set(dom.cx, dom.cy, dom.half);
    u.uRes.value = this.res;
    u.uH.value = h;
    u.uStrength.value = p.strength;
    const prevRT = this.renderer.getRenderTarget();
    const prevClear = this.renderer.getClearColor(new THREE.Color());
    const prevAlpha = this.renderer.getClearAlpha();
    this.renderer.setRenderTarget(this.raw);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear(true, false, false);
    this.renderer.render(this.splatScene, this.camera);
    this.renderer.setRenderTarget(prevRT);
    this.renderer.setClearColor(prevClear, prevAlpha);
    this.reduceMax();
  }

  private uploadData(enc: EncodedText): void {
    if (this.dataEnc === enc && this.dataTex) return;
    this.dataTex?.dispose();
    const n = Math.max(1, enc.count);
    const h = Math.ceil(n / DATA_WIDTH);
    const arr = new Float32Array(DATA_WIDTH * h * 4);
    for (let i = 0; i < enc.count; i++) {
      arr[4 * i] = enc.S[i];
      arr[4 * i + 1] = enc.prev[i];
    }
    const tex = new THREE.DataTexture(arr, DATA_WIDTH, h, THREE.RGBAFormat, THREE.FloatType);
    tex.minFilter = tex.magFilter = THREE.NearestFilter;
    tex.needsUpdate = true;
    this.dataTex = tex;
    this.dataCount = enc.count;
    this.dataEnc = enc;
  }

  /** Data texture for the recurrence display material. */
  recurrenceData(enc: EncodedText): { tex: THREE.DataTexture; width: number } {
    this.uploadData(enc);
    return { tex: this.dataTex!, width: DATA_WIDTH };
  }

  /** Recurrence matrix window rendered into the raw field (res × res). */
  recurrence(enc: EncodedText, w: MatrixWindow, p: RecurrenceParams, res: number): void {
    this.lastKind = 'recurrence';
    this.setResolution(res);
    if (!this.caps.floatTargets) {
      this.path = 'cpu';
      this.pathReason = 'float render targets unavailable';
      this.cpuRaw = matrixCPU(enc.S, enc.prev, enc.count, w, this.res, p);
      this.cpuMax = maxOf(this.cpuRaw);
      return;
    }
    this.path = 'gpu';
    this.pathReason = '';
    this.uploadData(enc);
    const u = this.recMat.uniforms;
    u.tData.value = this.dataTex;
    u.uCount.value = this.dataCount;
    u.uRelation.value = RELATION_ID[p.relation];
    (u.uInterval.value as THREE.Vector2).set(p.intervalMin, p.intervalMax);
    u.uNgram.value = Math.max(1, Math.min(8, Math.floor(p.ngram)));
    (u.uWindow.value as THREE.Vector3).set(w.i0, w.j0, w.span);
    u.uRes.value = this.res;
    this.runQuad(this.recMat, this.raw!);
    this.reduceMax();
  }

  private reduceMax(): void {
    let src = this.raw!;
    for (const dst of this.reduce) {
      this.reduceMat.uniforms.tIn.value = src.texture;
      (this.reduceMat.uniforms.uInSize.value as THREE.Vector2).set(src.width, src.height);
      this.runQuad(this.reduceMat, dst);
      src = dst;
    }
  }

  /** Normalize the raw field into [0,1]; optionally smooth (σ as fraction of the width). */
  tone(t: ToneParams, smoothing: number): void {
    if (this.path === 'cpu') {
      const n = this.res * this.res;
      const tone = new Float32Array(n);
      for (let i = 0; i < n; i++) tone[i] = toneValue(this.cpuRaw[i], this.cpuMax, t);
      this.cpuTone = this.upload(this.cpuTone, tone);
      this.cpuSmooth = this.upload(this.cpuSmooth, smoothCPU(tone, this.res, smoothing * this.res));
      return;
    }
    const u = this.toneMat.uniforms;
    u.tRaw.value = this.raw!.texture;
    u.tMax.value = this.reduce.length ? this.reduce[this.reduce.length - 1].texture : this.raw!.texture;
    u.uAuto.value = t.normalization === 'auto' ? 1 : 0;
    u.uLog.value = t.scale === 'log' ? 1 : 0;
    u.uReference.value = t.reference;
    u.uExposure.value = t.exposure;
    u.uContrast.value = t.contrast;
    u.uThreshold.value = t.threshold;
    this.runQuad(this.toneMat, this.toneRT!);
    const b = this.blurMat.uniforms;
    b.uSigma.value = smoothing * this.res;
    (b.uSize.value as THREE.Vector2).set(this.res, this.res);
    b.tIn.value = this.toneRT!.texture;
    (b.uDir.value as THREE.Vector2).set(1, 0);
    this.runQuad(this.blurMat, this.blurA!);
    b.tIn.value = this.blurA!.texture;
    (b.uDir.value as THREE.Vector2).set(0, 1);
    this.runQuad(this.blurMat, this.blurB!);
  }

  private upload(prev: THREE.DataTexture | null, data: Float32Array): THREE.DataTexture {
    const half = new Uint16Array(data.length * 4);
    for (let i = 0; i < data.length; i++) half[4 * i] = THREE.DataUtils.toHalfFloat(data[i]);
    if (prev && prev.image.width === this.res) {
      prev.image.data = half;
      prev.needsUpdate = true;
      return prev;
    }
    prev?.dispose();
    const tex = new THREE.DataTexture(half, this.res, this.res, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }

  /** Normalized field texture. */
  get toneTexture(): THREE.Texture | null {
    return this.path === 'cpu' ? this.cpuTone : (this.toneRT?.texture ?? null);
  }

  /** Smoothed normalized field texture. */
  get smoothTexture(): THREE.Texture | null {
    return this.path === 'cpu' ? this.cpuSmooth : (this.blurB?.texture ?? null);
  }

  /** Maximum of the raw field (one read-back; used to lock a shared reference). */
  readMax(): number {
    if (this.path === 'cpu') return this.cpuMax;
    const last = this.reduce[this.reduce.length - 1] ?? this.raw!;
    return this.readTarget(last)[0];
  }

  /** Read a target's R channel (verification and comparison metrics). */
  readTarget(rt: THREE.WebGLRenderTarget): Float32Array {
    const n = rt.width * rt.height;
    const out = new Float32Array(n);
    if (rt.texture.type === THREE.HalfFloatType) {
      const buf = new Uint16Array(n * 4);
      this.renderer.readRenderTargetPixels(rt, 0, 0, rt.width, rt.height, buf);
      for (let i = 0; i < n; i++) out[i] = THREE.DataUtils.fromHalfFloat(buf[4 * i]);
    } else {
      const buf = new Float32Array(n * 4);
      this.renderer.readRenderTargetPixels(rt, 0, 0, rt.width, rt.height, buf);
      for (let i = 0; i < n; i++) out[i] = buf[4 * i];
    }
    return out;
  }

  readRaw(): Float32Array {
    return this.path === 'cpu' ? this.cpuRaw.slice() : this.readTarget(this.raw!);
  }

  readTone(): Float32Array {
    if (this.path === 'cpu') {
      const d = this.cpuTone!.image.data as Uint16Array;
      const out = new Float32Array(this.res * this.res);
      for (let i = 0; i < out.length; i++) out[i] = THREE.DataUtils.fromHalfFloat(d[4 * i]);
      return out;
    }
    return this.readTarget(this.toneRT!);
  }

  private disposeTargets(): void {
    this.raw?.dispose();
    for (const r of this.reduce) r.dispose();
    this.toneRT?.dispose();
    this.blurA?.dispose();
    this.blurB?.dispose();
    this.raw = this.toneRT = this.blurA = this.blurB = null;
    this.reduce = [];
  }

  dispose(): void {
    this.disposeTargets();
    this.cpuTone?.dispose();
    this.cpuSmooth?.dispose();
    this.dataTex?.dispose();
    this.splatGeo.dispose();
    for (const m of [this.splatMat, this.recMat, this.reduceMat, this.toneMat, this.blurMat]) m.dispose();
    (this.quad.geometry as THREE.BufferGeometry).dispose();
    this.res = 0;
  }
}

/** Separable Gaussian on the CPU (fallback path; same kernel as BLUR_FRAG). */
export function smoothCPU(src: Float32Array, res: number, sigma: number): Float32Array {
  if (sigma < 0.01) return src.slice();
  const r = Math.min(48, Math.ceil(3 * sigma));
  const w: number[] = [];
  for (let k = -r; k <= r; k++) w.push(Math.exp((-0.5 * k * k) / (sigma * sigma)));
  const pass = (a: Float32Array, dx: number, dy: number) => {
    const out = new Float32Array(a.length);
    for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
      let s = 0, ws = 0;
      for (let k = -r; k <= r; k++) {
        const qx = Math.min(res - 1, Math.max(0, x + dx * k)), qy = Math.min(res - 1, Math.max(0, y + dy * k));
        s += w[k + r] * a[qy * res + qx];
        ws += w[k + r];
      }
      out[y * res + x] = s / ws;
    }
    return out;
  };
  return pass(pass(src, 1, 0), 0, 1);
}
