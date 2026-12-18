import type { EncodedText } from '../encoding/types';
import { LAYOUTS } from './layouts';
import { normalizeArray } from './normalization';
import { fieldValues, sourceValues } from './sources';
import type { Bindings, LayoutInput, MappingParams, Source, StructureSpec } from './types';
import { INDEX_ONLY_BINDINGS } from './types';

export function effectiveBindings(spec: StructureSpec, params: MappingParams): Bindings {
  return spec.basis === 'index' ? INDEX_ONLY_BINDINGS : params.bindings;
}

function channel(enc: EncodedText, source: Source, params: MappingParams): Float64Array {
  const values = sourceValues(enc, source);
  if (values === null) return new Float64Array(enc.count);
  return normalizeArray(values, params.normalization, params.fixedRef);
}

export function buildLayoutInput(enc: EncodedText, spec: StructureSpec, params: MappingParams): LayoutInput {
  const b = effectiveBindings(spec, params);
  const raw = fieldValues(enc, b.order);
  const order = new Float64Array(enc.count);
  for (let i = 0; i < enc.count; i++) order[i] = raw[i];
  const usesRadial = LAYOUTS[spec.layout].usesRadial;
  return {
    count: enc.count,
    order,
    x: channel(enc, b.x, params),
    y: channel(enc, b.y, params),
    z: channel(enc, b.z, params),
    radial: usesRadial ? channel(enc, b.radial, params) : new Float64Array(enc.count),
    params,
  };
}

/**
 * Compute the coordinates of a structure. Pure and deterministic:
 * the same encoding + spec + params always yield identical output.
 */
export function computeStructure(
  enc: EncodedText,
  spec: StructureSpec,
  params: MappingParams,
  out: Float32Array = new Float32Array(enc.count * 3),
): Float32Array {
  if (out.length !== enc.count * 3) throw new Error('computeStructure: output length mismatch');
  LAYOUTS[spec.layout].fn(buildLayoutInput(enc, spec, params), out);
  return out;
}
