import type { ExperimentConfig } from './config';

export type ChangeScope =
  | 'text'
  | 'encoding'
  | 'mapping'
  | 'structure'
  | 't'
  | 'playback'
  | 'observation'
  | 'rendering'
  | 'mode'
  | 'hyperNorm'
  | 'hyperRotation'
  | 'hyperProjection'
  | 'hyperInspector'
  | 'studio'
  | 'field'
  | 'surface'
  | 'shadow'
  | 'input' | 'sculpt' | 'sculptView' | 'sculptRender'
  | 'all';

type Listener = (scopes: Set<ChangeScope>) => void;

/**
 * Minimal state container. Changes are batched per animation frame and
 * dispatched with the set of scopes that changed, so the controller can
 * recompute only what is needed.
 */
export class Store {
  text: string;
  config: ExperimentConfig;
  /** Runtime-only playback flag (not part of the saved experiment). */
  playing = false;
  /** Runtime-only: 4D auto rotation running (per-plane switches are saved). */
  rotating = false;
  /** Runtime-only: render with the default rotation order for A/B comparison. */
  compareDefaultOrder = false;
  private listeners: Listener[] = [];
  private pending = new Set<ChangeScope>();
  private scheduled = false;

  constructor(text: string, config: ExperimentConfig) {
    this.text = text;
    this.config = config;
  }

  subscribe(fn: Listener): void {
    this.listeners.push(fn);
  }

  update(scope: ChangeScope, mutate: (c: ExperimentConfig) => void): void {
    mutate(this.config);
    this.emit(scope);
  }

  setText(text: string): void {
    this.text = text;
    this.emit('text');
  }

  emit(scope: ChangeScope): void {
    this.pending.add(scope);
    if (this.scheduled) return;
    this.scheduled = true;
    requestAnimationFrame(() => this.flush());
  }

  /** Dispatch immediately (used for the first render and after loading). */
  flush(): void {
    this.scheduled = false;
    if (this.pending.size === 0) return;
    const scopes = this.pending;
    this.pending = new Set();
    for (const l of this.listeners) l(scopes);
  }
}
