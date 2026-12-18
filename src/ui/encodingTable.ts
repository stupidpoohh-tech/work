import type { EncodedText } from '../encoding/types';
import { visibleUnit } from '../encoding/text';
import { h } from './controls';

const ROW_H = 18;

/**
 * Virtualized encoding table: only visible rows exist in the DOM, so
 * 10,000+ units scroll without cost. Row i always shows unit i.
 */
export class EncodingTable {
  readonly el: HTMLElement;
  private viewport: HTMLElement;
  private spacer: HTMLElement;
  private body: HTMLElement;
  private enc: EncodedText | null = null;
  private selected = -1;
  private selectedS = -1;
  onSelect: ((i: number) => void) | null = null;

  constructor() {
    const head = h(
      'div',
      { class: 'trow thead' },
      h('span', { class: 'c-i' }, 'index'),
      h('span', { class: 'c-u' }, 'unit'),
      h('span', {}, 'S'),
      h('span', {}, 'C'),
      h('span', {}, 'R'),
      h('span', {}, 'D'),
    );
    this.spacer = h('div', { class: 'tspacer' });
    this.body = h('div', { class: 'tbody' });
    this.viewport = h('div', { class: 'tviewport' }, this.spacer, this.body);
    this.el = h('div', { class: 'enc-table' }, head, this.viewport);
    this.viewport.addEventListener('scroll', () => this.draw());
    this.body.addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest('[data-i]') as HTMLElement | null;
      if (row) this.onSelect?.(parseInt(row.dataset.i!, 10));
    });
    new ResizeObserver(() => this.draw()).observe(this.viewport);
  }

  setData(enc: EncodedText): void {
    this.enc = enc;
    this.spacer.style.height = `${enc.count * ROW_H}px`;
    if (this.selected >= enc.count) this.selected = -1;
    this.selectedS = this.selected >= 0 ? enc.S[this.selected] : -1;
    this.draw();
  }

  setSelected(i: number, scroll: boolean): void {
    this.selected = i;
    this.selectedS = this.enc && i >= 0 ? this.enc.S[i] : -1;
    if (scroll && i >= 0) {
      const top = i * ROW_H;
      const vh = this.viewport.clientHeight;
      if (top < this.viewport.scrollTop || top > this.viewport.scrollTop + vh - ROW_H) {
        this.viewport.scrollTop = Math.max(0, top - vh / 2);
      }
    }
    this.draw();
  }

  private draw(): void {
    const enc = this.enc;
    if (!enc) return;
    const top = this.viewport.scrollTop;
    const vh = this.viewport.clientHeight || 300;
    const first = Math.max(0, Math.floor(top / ROW_H) - 4);
    const last = Math.min(enc.count, Math.ceil((top + vh) / ROW_H) + 4);
    this.body.style.transform = `translateY(${first * ROW_H}px)`;
    const rows: string[] = [];
    for (let i = first; i < last; i++) {
      const cls = i === this.selected ? 'trow sel' : enc.S[i] === this.selectedS ? 'trow same' : 'trow';
      rows.push(
        `<div class="${cls}" data-i="${i}"><span class="c-i">${i}</span><span class="c-u">${esc(visibleUnit(enc.units[i]))}</span>` +
          `<span>${enc.S[i]}</span><span>${enc.C[i]}</span><span>${enc.R[i]}</span><span>${enc.D[i]}</span></div>`,
      );
    }
    this.body.innerHTML = rows.join('');
  }
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
