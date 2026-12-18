/// <reference lib="webworker" />
import { runJob } from './job';
import type { BuildJob, BuildResult } from './job';

/** Mesh generation off the UI thread. Same code path as the synchronous fallback. */
self.onmessage = (e: MessageEvent<BuildJob>) => {
  let r: BuildResult | { id: number; error: string };
  try {
    r = runJob(e.data);
  } catch (err) {
    r = { id: e.data.id, error: (err as Error).message };
  }
  const transfer: Transferable[] = [];
  if ('mesh' in r) {
    transfer.push(r.mesh.positions.buffer, r.mesh.indices.buffer);
    if (r.normals) transfer.push(r.normals.buffer);
    if (r.field) transfer.push(r.field.data.buffer);
    if (r.occ) transfer.push(r.occ.occ.buffer);
  }
  (self as unknown as Worker).postMessage(r, transfer);
};
