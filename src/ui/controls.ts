/**
 * Small DOM helpers for instrument-style controls.
 * Every control reads from a getter and writes through a setter, and exposes
 * refresh() so the whole panel can be re-synced after loading a config.
 */

export interface Control {
  el: HTMLElement;
  refresh(): void;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string | null)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else el.setAttribute(k, v);
  }
  for (const c of children) if (c !== null) el.append(c);
  return el;
}

/** Panel section; clicking the title folds it to the title line. */
export function section(title: string, ...children: (Node | null)[]): HTMLElement {
  const head = h('h3', { class: 'fold', title: 'fold / unfold' }, title);
  const el = h('section', { class: 'sec' }, head, ...children);
  head.addEventListener('click', () => el.classList.toggle('folded'));
  return el;
}

function fmt(v: number, step: number): string {
  const decimals = step >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(step)));
  return v.toFixed(decimals);
}

export interface NumberOpts {
  label: string;
  min: number;
  max: number;
  step: number;
  get(): number;
  set(v: number): void;
  /** Optional suffix text computed on refresh (e.g. resolved auto width). */
  note?: () => string;
  title?: string;
}

/** Slider + numeric field. The numeric field accepts values beyond the slider range. */
export function numberControl(o: NumberOpts): Control {
  const range = h('input', { type: 'range', min: String(o.min), max: String(o.max), step: String(o.step) });
  const num = h('input', { type: 'number', step: String(o.step) });
  const note = h('span', { class: 'note' });
  const label = h('label', { class: 'lbl' }, o.label);
  if (o.title) label.title = o.title;
  const el = h('div', { class: 'row num' }, label, range, num, note);
  const apply = (v: number) => {
    if (!Number.isFinite(v)) return;
    o.set(v);
    sync(false);
  };
  const sync = (setNum = true) => {
    const v = o.get();
    range.value = String(v);
    if (setNum) num.value = fmt(v, o.step);
    note.textContent = o.note ? o.note() : '';
  };
  range.addEventListener('input', () => {
    apply(parseFloat(range.value));
    num.value = fmt(o.get(), o.step);
  });
  num.addEventListener('input', () => apply(parseFloat(num.value)));
  num.addEventListener('change', () => sync(true));
  sync();
  return { el, refresh: () => sync() };
}

export interface SelectOpts<T extends string> {
  label: string;
  options: { value: T; label: string }[];
  get(): T;
  set(v: T): void;
}

export function selectControl<T extends string>(o: SelectOpts<T>): Control & { select: HTMLSelectElement } {
  const select = h('select');
  for (const opt of o.options) select.append(h('option', { value: opt.value }, opt.label));
  const el = h('div', { class: 'row sel' }, h('label', { class: 'lbl' }, o.label), select);
  select.addEventListener('change', () => o.set(select.value as T));
  const refresh = () => {
    select.value = o.get();
  };
  refresh();
  return { el, refresh, select };
}

export function segmented<T extends string>(o: SelectOpts<T>): Control {
  const group = h('div', { class: 'seg' });
  const buttons = o.options.map((opt) => {
    const b = h('button', { type: 'button', 'data-v': opt.value }, opt.label);
    b.addEventListener('click', () => {
      o.set(opt.value);
      refresh();
    });
    group.append(b);
    return b;
  });
  const el = h('div', { class: 'row segrow' }, o.label ? h('label', { class: 'lbl' }, o.label) : null, group);
  const refresh = () => {
    const v = o.get();
    for (const b of buttons) b.classList.toggle('on', b.dataset.v === v);
  };
  refresh();
  return { el, refresh };
}

export function button(label: string, onClick: () => void, title = ''): HTMLButtonElement {
  const b = h('button', { type: 'button', class: 'btn' }, label);
  if (title) b.title = title;
  b.addEventListener('click', onClick);
  return b;
}

export function checkbox(label: string, get: () => boolean, set: (v: boolean) => void): Control {
  const input = h('input', { type: 'checkbox' });
  const el = h('label', { class: 'row chk' }, input, h('span', {}, label));
  input.addEventListener('change', () => set(input.checked));
  const refresh = () => {
    input.checked = get();
  };
  refresh();
  return { el, refresh };
}
