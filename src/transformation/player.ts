export type LoopMode = 'once' | 'repeat' | 'pingpong';

export interface PlaybackState {
  /** Transformation progress 0..1. */
  t: number;
  playing: boolean;
  /** +1 forward, −1 reverse. */
  direction: 1 | -1;
  loop: LoopMode;
  /** Speed multiplier. At 1× a full transformation takes BASE_DURATION seconds. */
  speed: number;
}

export const BASE_DURATION = 4;

/**
 * Advance the playback by dt seconds. Returns the new state (pure function).
 */
export function advance(s: PlaybackState, dt: number): PlaybackState {
  if (!s.playing) return s;
  let t = s.t + (s.direction * s.speed * dt) / BASE_DURATION;
  let direction = s.direction;
  let playing: boolean = s.playing;
  if (t > 1 || t < 0) {
    switch (s.loop) {
      case 'once':
        t = Math.min(1, Math.max(0, t));
        playing = false;
        break;
      case 'repeat':
        t = t > 1 ? t - Math.floor(t) : 1 + (t - Math.ceil(t));
        if (t === 1 && s.direction > 0) t = 0;
        break;
      case 'pingpong':
        if (t > 1) t = 2 - t;
        else t = -t;
        t = Math.min(1, Math.max(0, t));
        direction = (s.direction === 1 ? -1 : 1) as 1 | -1;
        break;
    }
  }
  return { ...s, t, direction, playing };
}
