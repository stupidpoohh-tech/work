import type { ExperimentConfig } from '../state/config';
import { mergeConfig } from '../state/config';

/** FNV-1a 32-bit hash of the NFC text, used to check that a config is re-applied to the same text. */
export function textHash(text: string): string {
  const s = text.normalize('NFC');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export interface ExperimentFile {
  format: 'the-other-work/experiment';
  version: 1;
  textHash: string;
  text: string | null;
  config: ExperimentConfig;
}

export function serializeExperiment(text: string, config: ExperimentConfig, includeText: boolean): string {
  const file: ExperimentFile = {
    format: 'the-other-work/experiment',
    version: 1,
    textHash: textHash(text),
    text: includeText ? text : null,
    config,
  };
  return JSON.stringify(file, null, 2);
}

export function parseExperiment(json: string): { text: string | null; textHash: string | null; config: ExperimentConfig } {
  const data = JSON.parse(json) as Partial<ExperimentFile> & Record<string, unknown>;
  // Accept either a full experiment file or a bare config object.
  const rawConfig = data.format === 'the-other-work/experiment' ? data.config : data;
  return {
    text: typeof data.text === 'string' ? data.text : null,
    textHash: typeof data.textHash === 'string' ? data.textHash : null,
    config: mergeConfig(rawConfig),
  };
}
