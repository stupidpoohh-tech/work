import type { Store } from '../state/store';
import { button, h } from './controls';

export interface SurfaceTransport {
  el: HTMLElement;
  refresh(): void;
  toggle(): void;
  setPlaying(on: boolean): void;
}

/**
 * Bottom bar of the surface modes: transformation progress 0 → 1
 * (flat sheet → relief / folded sheet / perforated sheet).
 */
export function buildSurfaceTransport(store: Store, hooks: { toggle(): void; snapshot(): void; setProgress(v: number): void }): SurfaceTransport {
  const play = button('▶', () => hooks.toggle(), 'play flat ↔ deformed (space)');
  const toStart = button('|◀', () => hooks.setProgress(0), 'flat (0 %)');
  const toEnd = button('▶|', () => hooks.setProgress(1), 'deformed (100 %)');
  const snap = button('png', () => hooks.snapshot(), 'save the current view');
  const slider = h('input', { type: 'range', min: '0', max: '1', step: '0.001', class: 'tslider' });
  const pct = h('input', { type: 'number', min: '0', max: '100', step: '0.1', class: 'tpct' });
  slider.addEventListener('input', () => hooks.setProgress(parseFloat(slider.value)));
  pct.addEventListener('input', () => {
    const v = parseFloat(pct.value);
    if (Number.isFinite(v)) hooks.setProgress(v / 100);
  });
  const label = h('div', { class: 'tl-label' });
  const el = h(
    'div',
    { class: 'timeline surface' },
    h('div', { class: 'tl-transport' }, play, toStart, toEnd, snap),
    h('div', { class: 'tl-track' }, label, h('div', { class: 'tl-slider' }, slider, pct)),
  );
  const refresh = () => {
    const p = store.config.studio.progress;
    slider.value = String(p);
    if (document.activeElement !== pct) pct.value = (p * 100).toFixed(1);
    const s = store.config.studio;
    const kind = s.mode === 'projection' ? s.shadow.target : s.surface;
    label.textContent = `progress ${(p * 100).toFixed(1)}%  ·  ${kind === 'perforation' ? 'solid sheet → removed regions' : kind === 'crease' ? 'flat sheet → folded' : 'flat sheet → relief'}`;
  };
  refresh();
  return {
    el,
    refresh,
    toggle: () => hooks.toggle(),
    setPlaying(on) {
      play.textContent = on ? '❚❚' : '▶';
      play.classList.toggle('on', on);
    },
  };
}
