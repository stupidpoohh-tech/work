/**
 * Interpolation (easing) functions: t ∈ [0,1] → [0,1].
 * The first implementation uses linear interpolation only. New functions are
 * added by registering them here; configs reference them by id.
 */
export type EasingFn = (t: number) => number;

export const EASINGS: Record<string, { label: string; fn: EasingFn }> = {
  linear: { label: 'Linear', fn: (t) => t },
};

export type EasingId = keyof typeof EASINGS;

export function getEasing(id: string): EasingFn {
  return (EASINGS[id] ?? EASINGS.linear).fn;
}
