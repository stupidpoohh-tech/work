import { EASINGS } from '../transformation/easing';
import type { LoopMode } from '../transformation/player';
import type { Store } from '../state/store';
import { LAYOUTS } from '../mapping/layouts';
import type { Control } from './controls';
import { button, h, numberControl, segmented, selectControl } from './controls';

export interface Timeline {
  el: HTMLElement;
  /** Sync UI with config (called every frame while playing). */
  refresh(): void;
  setVerification(text: string, ok: boolean): void;
}

export function buildTimeline(store: Store): Timeline {
  const tr = () => store.config.transformation;
  const controls: Control[] = [];

  const play = button('▶', () => {
    store.update('playback', (c) => {
      const t = c.transformation;
      if (!store.playing) {
        // restart from the far end when finished in "once" mode
        if (t.loop === 'once' && ((t.direction > 0 && t.t >= 1) || (t.direction < 0 && t.t <= 0))) t.t = t.direction > 0 ? 0 : 1;
      }
    });
    store.playing = !store.playing;
    store.emit('playback');
  }, 'play / pause (space)');
  const reverse = button('⇆', () => {
    store.update('playback', (c) => (c.transformation.direction = c.transformation.direction === 1 ? -1 : 1));
  }, 'reverse direction');
  const toStart = button('|◀', () => store.update('t', (c) => (c.transformation.t = 0)), 't = 0 %');
  const toEnd = button('▶|', () => store.update('t', (c) => (c.transformation.t = 1)), 't = 100 %');

  const slider = h('input', { type: 'range', min: '0', max: '1', step: '0.0001', class: 'tslider' });
  const pct = h('input', { type: 'number', min: '0', max: '100', step: '0.1', class: 'tpct' });
  slider.addEventListener('input', () => store.update('t', (c) => (c.transformation.t = parseFloat(slider.value))));
  pct.addEventListener('input', () => {
    const v = parseFloat(pct.value);
    if (Number.isFinite(v)) store.update('t', (c) => (c.transformation.t = Math.min(1, Math.max(0, v / 100))));
  });

  const loop = segmented<LoopMode>({
    label: '',
    options: [
      { value: 'once', label: 'once' },
      { value: 'repeat', label: 'repeat' },
      { value: 'pingpong', label: 'ping-pong' },
    ],
    get: () => tr().loop,
    set: (v) => store.update('playback', (c) => (c.transformation.loop = v)),
  });
  const speed = numberControl({ label: 'speed', min: 0.05, max: 4, step: 0.05, get: () => tr().speed, set: (v) => store.update('playback', (c) => (c.transformation.speed = Math.max(0.01, v))) });
  const easing = selectControl<string>({
    label: 'interp',
    options: Object.entries(EASINGS).map(([value, e]) => ({ value, label: e.label })),
    get: () => tr().easing,
    set: (v) => store.update('t', (c) => (c.transformation.easing = v)),
  });
  controls.push(loop, speed, easing);

  const label = h('div', { class: 'tl-label' });
  const verify = h('div', { class: 'tl-verify' });
  const el = h(
    'div',
    { class: 'timeline' },
    h('div', { class: 'tl-transport' }, toStart, play, toEnd, reverse),
    h('div', { class: 'tl-track' }, label, h('div', { class: 'tl-slider' }, slider, pct, h('span', { class: 'unit' }, '%')), verify),
    h('div', { class: 'tl-opts' }, loop.el, speed.el, easing.el),
  );

  const refresh = () => {
    const t = tr();
    slider.value = String(t.t);
    if (document.activeElement !== pct) pct.value = (t.t * 100).toFixed(1);
    play.textContent = store.playing ? '❚❚' : '▶';
    reverse.classList.toggle('on', t.direction < 0);
    label.textContent = `${LAYOUTS[t.from.layout].label} · ${t.from.basis === 'index' ? 'index' : 'S·C·R·D'}   →   ${LAYOUTS[t.to.layout].label} · ${t.to.basis === 'index' ? 'index' : 'S·C·R·D'}`;
    for (const c of controls) c.refresh();
  };

  refresh();
  return {
    el,
    refresh,
    setVerification: (text, ok) => {
      verify.textContent = text;
      verify.classList.toggle('bad', !ok);
    },
  };
}

