import type * as THREE from 'three';

export interface GpuCapabilities {
  webgl2: boolean;
  /** Float / half-float colour targets can be rendered to. */
  floatTargets: boolean;
  /** Additive blending into 32-bit float targets. */
  floatBlend: boolean;
  maxPointSize: number;
  maxTextureSize: number;
  vertexTextures: boolean;
}

export function detectCapabilities(renderer: THREE.WebGLRenderer): GpuCapabilities {
  const gl = renderer.getContext();
  const webgl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
  const ext = renderer.extensions;
  const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array | number[] | null;
  return {
    webgl2,
    floatTargets: webgl2 && ext.has('EXT_color_buffer_float'),
    floatBlend: ext.has('EXT_float_blend'),
    maxPointSize: range ? Number(range[1]) : 1,
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
    vertexTextures: (gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) as number) > 0,
  };
}

export function describeCapabilities(c: GpuCapabilities): string {
  return [
    c.webgl2 ? 'WebGL2' : 'WebGL1',
    `float targets ${c.floatTargets ? '✓' : '✗'}`,
    `float blend ${c.floatBlend ? '✓' : '✗ (half float)'}`,
    `point ≤ ${c.maxPointSize}px`,
    `texture ≤ ${c.maxTextureSize}`,
  ].join(' · ');
}
