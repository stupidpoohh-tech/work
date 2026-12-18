import type { Store } from '../state/store';
import { button, h } from './controls';
import { angleReadout } from './hyperPanel';

export interface HyperTransport {
  el: HTMLElement;
  refresh(): void;
  setRecording(on: boolean): void;
  setFrozenNote(text: string): void;
}

/**
 * Bottom bar of the 4D mode: auto rotation transport, freeze, video capture.
 * 4D rotation is controlled here and in the right panel; the 3D camera is
 * controlled only by dragging the view — the two never affect each other.
 */
export function buildHyperTransport(store: Store, hooks: { toggleRecord(): void; snapshot(): void }): HyperTransport {
  const play = button('▶', () => {
    store.rotating = !store.rotating;
    if (store.rotating && !store.config.hyper.rotation.auto.some(Boolean)) frozen.textContent = 'no plane has auto rotation enabled';
    else frozen.textContent = '';
    store.emit('hyperRotation');
  }, 'auto rotation on / off (space)');
  const freeze = button('freeze', () => {
    store.rotating = false;
    frozen.textContent = `frozen · ${angleReadout(store.config.hyper.rotation.angles).replace(/\s+/g, ' ')}`;
    store.emit('hyperRotation');
  }, 'stop auto rotation and hold the current 4D form');
  const rec = button('● rec', () => hooks.toggleRecord(), 'record the view as WebM video');
  const snap = button('png', () => hooks.snapshot(), 'save the current view');
  const readout = h('div', { class: 'tl-label angles' });
  const frozen = h('div', { class: 'tl-verify' });
  const el = h('div', { class: 'timeline hyper' }, h('div', { class: 'tl-transport' }, play, freeze, rec, snap), h('div', { class: 'tl-track' }, readout, frozen));
  const refresh = () => {
    if (store.rotating && frozen.textContent.startsWith('frozen')) frozen.textContent = '';
    play.textContent = store.rotating ? '❚❚' : '▶';
    play.classList.toggle('on', store.rotating);
    readout.textContent = angleReadout(store.config.hyper.rotation.angles);
  };
  refresh();
  return {
    el,
    refresh,
    setRecording: (on) => {
      rec.classList.toggle('on', on);
      rec.textContent = on ? '■ stop' : '● rec';
    },
    setFrozenNote: (t) => (frozen.textContent = t),
  };
}
