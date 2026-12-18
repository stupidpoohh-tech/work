import type { EncodedText } from '../encoding/types';
import type { Store } from '../state/store';
import { button, h, numberControl } from './controls';
import { EncodingTable } from './encodingTable';
import { SAMPLES } from './samples';

export interface LeftPanelHooks {
  exportCSV(): void;
  exportJSON(): void;
  loadTextFile(): void;
  select(i: number, from: 'table' | 'text'): void;
}

export interface LeftPanel {
  textarea: HTMLTextAreaElement;
  table: EncodingTable;
  setEncoding(enc: EncodedText): void;
  /** Select the characters of unit i in the textarea (when raw text is NFC). */
  revealInText(enc: EncodedText, i: number): void;
  refresh(): void;
}

export function buildLeftPanel(root: HTMLElement, store: Store, hooks: LeftPanelHooks): LeftPanel {
  const textarea = h('textarea', { spellcheck: 'false', placeholder: '여기에 글을 입력하거나 붙여넣습니다.' });
  textarea.value = store.text;
  textarea.addEventListener('input', () => store.setText(textarea.value));

  const caretToUnit = () => {
    const offset = textarea.selectionStart;
    const before = textarea.value.slice(0, offset).normalize('NFC');
    const i = Array.from(before).length;
    hooks.select(i, 'text');
  };
  textarea.addEventListener('click', caretToUnit);
  textarea.addEventListener('keyup', (e) => {
    if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') caretToUnit();
  });

  const sample = h('select', { class: 'mini' }, h('option', { value: '' }, 'sample…'), ...SAMPLES.map((s) => h('option', { value: s.id }, s.label)));
  sample.addEventListener('change', () => {
    const s = SAMPLES.find((x) => x.id === sample.value);
    sample.value = '';
    if (!s) return;
    textarea.value = s.text;
    store.setText(s.text);
  });

  const nCtl = numberControl({
    label: 'unit N',
    min: 1,
    max: 8,
    step: 1,
    get: () => store.config.encoding.n,
    set: (v) => store.update('encoding', (c) => (c.encoding.n = Math.max(1, Math.min(16, Math.round(v))))),
    title: 'Observation unit: N consecutive characters (sliding window). N = 1: single characters.',
  });

  const stats = h('div', { class: 'stats' });
  const table = new EncodingTable();
  table.onSelect = (i) => hooks.select(i, 'table');

  root.append(
    h('div', { class: 'sec-head' }, h('h3', {}, 'Source text'), h('div', { class: 'row btns' }, sample, button('.txt', hooks.loadTextFile, 'load a UTF-8 text file'))),
    textarea,
    nCtl.el,
    stats,
    h('div', { class: 'sec-head' }, h('h3', {}, 'Encoding'), h('div', { class: 'row btns' }, button('csv', hooks.exportCSV), button('json', hooks.exportJSON))),
    table.el,
  );

  return {
    textarea,
    table,
    setEncoding(enc) {
      const nfcChanged = enc.raw !== enc.source;
      const lines = enc.chars.filter((c) => c === '\n').length + (enc.chars.length ? 1 : 0);
      stats.innerHTML =
        `<span>chars <b>${enc.chars.length}</b></span><span>units <b>${enc.count}</b></span>` +
        `<span>distinct <b>${enc.distinct.length}</b></span><span>lines <b>${lines}</b></span>` +
        (nfcChanged ? `<span class="warn">NFC applied</span>` : '');
      table.setData(enc);
    },
    revealInText(enc, i) {
      if (enc.raw !== enc.source || i < 0 || i >= enc.count) return;
      let start = 0;
      for (let k = 0; k < i; k++) start += enc.chars[k].length;
      let end = start;
      for (let k = i; k < i + enc.n; k++) end += enc.chars[k].length;
      textarea.setSelectionRange(start, end);
      // scroll the textarea so the selection is visible
      const ratio = start / Math.max(1, textarea.value.length);
      textarea.scrollTop = Math.max(0, ratio * textarea.scrollHeight - textarea.clientHeight / 2);
    },
    refresh() {
      if (textarea.value !== store.text) textarea.value = store.text;
      nCtl.refresh();
    },
  };
}
