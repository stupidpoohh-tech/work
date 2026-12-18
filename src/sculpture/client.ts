import { runJob } from './job';
import type { BuildJob, BuildResult } from './job';

/**
 * Build scheduler. One job runs at a time; while it runs only the most
 * recent request is kept (older ones are dropped), so long interactions
 * never queue up work.
 * Falls back to synchronous builds when workers are unavailable.
 */
export class SculptureClient {
  private worker: Worker | null = null;
  private busy = false;
  private pending: BuildJob | null = null;
  private nextId = 1;
  mode: 'worker' | 'main thread' = 'main thread';
  onResult: ((r: BuildResult, job: BuildJob) => void) | null = null;
  onError: ((msg: string) => void) | null = null;
  private running: BuildJob | null = null;

  constructor(tag: string) {
    try {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: `sculpture-${tag}` });
      this.worker.onmessage = (e) => this.done(e.data);
      this.worker.onerror = (e) => {
        this.onError?.(`worker failed (${e.message}); building on the main thread`);
        this.worker?.terminate();
        this.worker = null;
        this.mode = 'main thread';
        this.busy = false;
        this.flush();
      };
      this.mode = 'worker';
    } catch {
      this.worker = null;
    }
  }

  get working(): boolean {
    return this.busy || this.pending !== null;
  }

  request(job: Omit<BuildJob, 'id'>): number {
    const id = this.nextId++;
    this.pending = { ...job, id };
    this.flush();
    return id;
  }

  private flush(): void {
    if (this.busy || !this.pending) return;
    const job = this.pending;
    this.pending = null;
    this.busy = true;
    this.running = job;
    if (this.worker) this.worker.postMessage(job);
    else {
      // let the UI paint between synchronous builds
      setTimeout(() => {
        try {
          this.done(runJob(job));
        } catch (err) {
          this.done({ id: job.id, error: (err as Error).message });
        }
      }, 0);
    }
  }

  private done(r: BuildResult | { id: number; error: string }): void {
    this.busy = false;
    const job = this.running!;
    this.running = null;
    if ('error' in r) this.onError?.(r.error);
    else this.onResult?.(r, job); // results arrive in request order; newer requests are still pending
    this.flush();
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}
