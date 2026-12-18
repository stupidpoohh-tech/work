import type { TimelineProcess } from '../state/config';
import type { LoopMode } from '../transformation/player';
import type { Store } from '../state/store';
import { button, h, numberControl, segmented, selectControl } from './controls';
import type { Control } from './controls';

export interface MaterialTimeline {
  el: HTMLElement;
  refresh(): void;
  setPlaying(on: boolean): void;
  setStage(text: string): void;
}

/** Bottom bar of the sculpture studio: materialization timeline. */
export function buildMaterialTimeline(store: Store, hooks: { toggle(): void; reverse(): void; setT(t: number): void; snapshot(): void }): MaterialTimeline {
  const T = () => store.config.sculpture.timeline;
  const controls: Control[] = [];
  const play = button('▶', () => hooks.toggle(), 'play / pause (space)');
  const rev = button('⇆', () => hooks.reverse(), 'reverse');
  const toStart = button('|◀', () => hooks.setT(0));
  const toEnd = button('▶|', () => hooks.setT(1));
  const snap = button('png', () => hooks.snapshot());
  const slider = h('input', { type: 'range', min: '0', max: '1', step: '0.001', class: 'tslider' });
  const pct = h('input', { type: 'number', min: '0', max: '100', step: '0.1', class: 'tpct' });
  slider.addEventListener('input', () => hooks.setT(parseFloat(slider.value)));
  pct.addEventListener('input', () => {
    const v = parseFloat(pct.value);
    if (Number.isFinite(v)) hooks.setT(v / 100);
  });
  const label = h('div', { class: 'tl-label' });
  const stage = h('div', { class: 'tl-verify' });
  const proc = selectControl<TimelineProcess>({
    label: 'process',
    options: [
      { value: 'build', label: 'materialize (mode process)' },
      { value: 'threshold', label: 'threshold sweep' },
      { value: 'section', label: 'section sweep' },
    ],
    get: () => T().process,
    set: (v) => store.update('sculpt', (c) => (c.sculpture.timeline.process = v)),
  });
  const loop = segmented<LoopMode>({
    label: '',
    options: [
      { value: 'once', label: 'once' },
      { value: 'repeat', label: 'repeat' },
      { value: 'pingpong', label: 'ping-pong' },
    ],
    get: () => T().loop,
    set: (v) => store.update('sculptView', (c) => (c.sculpture.timeline.loop = v)),
  });
  const speed = numberControl({ label: 'speed', min: 0.05, max: 4, step: 0.05, get: () => T().speed, set: (v) => store.update('sculptView', (c) => (c.sculpture.timeline.speed = Math.max(0.01, v))) });
  const from = numberControl({ label: 'from', min: 0, max: 1, step: 0.005, get: () => T().from, set: (v) => store.update('sculpt', (c) => (c.sculpture.timeline.from = v)) });
  const to = numberControl({ label: 'to', min: 0, max: 1, step: 0.005, get: () => T().to, set: (v) => store.update('sculpt', (c) => (c.sculpture.timeline.to = v)) });
  controls.push(proc, loop, speed, from, to);
  const el = h(
    'div',
    { class: 'timeline sculpt' },
    h('div', { class: 'tl-transport' }, toStart, play, toEnd, rev, snap),
    h('div', { class: 'tl-track' }, label, h('div', { class: 'tl-slider' }, slider, pct), stage),
    h('div', { class: 'tl-opts' }, proc.el, loop.el, speed.el, from.el, to.el),
  );
  const refresh = () => {
    const t = T();
    slider.value = String(t.t);
    if (document.activeElement !== pct) pct.value = (t.t * 100).toFixed(1);
    label.textContent = `materialization ${(t.t * 100).toFixed(1)}%  ·  ${t.process}${t.process === 'threshold' ? ` ${t.from} → ${t.to}` : ''}`;
    rev.classList.toggle('on', t.direction < 0);
    from.el.style.display = to.el.style.display = t.process === 'threshold' ? '' : 'none';
    for (const c of controls) c.refresh();
  };
  refresh();
  return {
    el,
    refresh,
    setPlaying(on) {
      play.textContent = on ? '❚❚' : '▶';
      play.classList.toggle('on', on);
    },
    setStage(text) {
      stage.textContent = text;
    },
  };
}
