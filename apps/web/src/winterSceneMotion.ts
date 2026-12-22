export type WinterSceneMotion = {
  fireStrength: number;
  flameScale: number;
  smokeOffset: number;
  snowOffset: number;
};

export type WinterSnowfall = {
  normalizedY: number;
  drift: number;
  opacity: number;
  size: number;
  speed: number;
};

export type WinterFlameMotion = {
  height: number;
  width: number;
  sway: number;
  tilt: number;
  opacity: number;
};

export type WinterEmberMotion = {
  rise: number;
  drift: number;
  opacity: number;
  size: number;
};

export const WINTER_SNOWFLAKE_COUNT = 48;
export function createCalendarTaps() {
  let count = 0;
  let last = -Infinity;
  let down: { id: number; time: number; x: number; y: number } | null = null;
  function cancel() {
    count = 0;
    down = null;
  }
  function tap(time: number) {
    if (time < last || time - last > 700) count = 0;
    last = time;
    if (++count !== 5) return false;
    cancel();
    return true;
  }
  return {
    cancel, tap,
    start(event: PointerEvent) {
      if (event.button !== 0 || !event.isPrimary) return cancel();
      down = { id: event.pointerId, time: event.timeStamp, x: event.clientX, y: event.clientY };
    },
    finish(event: PointerEvent) {
      const start = down;
      down = null;
      if (!start || start.id !== event.pointerId || event.timeStamp - start.time > 500 ||
          Math.hypot(start.x - event.clientX, start.y - event.clientY) > 24) {
        cancel();
        return false;
      }
      return tap(event.timeStamp);
    }
  };
}

export function getWinterScenePoint(normalizedX: number, normalizedY: number, viewWidth: number, viewHeight: number) {
  return {
    x: (normalizedX - 0.5) * viewWidth,
    y: (0.5 - normalizedY) * viewHeight
  };
}

export function getWinterSceneMotion(elapsedSeconds: number, heating: boolean): WinterSceneMotion {
  const time = Math.max(0, elapsedSeconds);
  const flicker = 0.5 + (
    Math.sin(time * 7.3) + Math.sin(time * 11.9 + 1.1) * 0.58 + Math.sin(time * 19.1 + 2.4) * 0.32
  ) / 3.8;

  return {
    fireStrength: heating ? 1.75 + flicker * 0.85 : 0.58 + flicker * 0.3,
    flameScale: heating ? 1.35 + flicker * 0.48 : 0.74 + flicker * 0.22,
    smokeOffset: (time * 0.32) % 1,
    snowOffset: time * 0.42
  };
}

export function getWinterSnowfall(elapsedSeconds: number, index: number, count: number): WinterSnowfall {
  const time = Math.max(0, elapsedSeconds);
  const safeCount = Math.max(1, count);
  const seed = ((index + 0.5) / safeCount + 0.137) % 1;
  const depth = (index * 0.5698402909980532) % 1;
  const speed = 0.03 + ((index * 0.7548776662466927) % 1) * 0.055;
  const phase = (((seed + time * speed) % 1) + 1) % 1;
  const drift = Math.sin(time * 0.38) * 0.0015
    + Math.sin(time * 0.74 + index * 1.31) * (0.001 + depth * 0.003);

  return {
    normalizedY: 0.22 + phase * 0.22,
    drift,
    opacity: 0.28 + depth * 0.35 + Math.sin(time * 0.55 + index * 2.17) * 0.012,
    size: 0.004 + ((index * 0.438579021) % 1) * 0.013,
    speed
  };
}

export function getWinterEmberMotion(elapsedSeconds: number, index: number, heating: boolean): WinterEmberMotion {
  const time = Math.max(0, elapsedSeconds);
  const variation = (index * 0.618033988749895) % 1;
  const phase = ((time * (0.32 + variation * 0.18) + index * 0.137) % 1 + 1) % 1;
  const envelope = Math.sin(Math.PI * phase);

  return {
    rise: phase,
    drift: Math.sin(time * 1.8 + index * 2.31) * (0.004 + variation * 0.004),
    opacity: envelope * (heating ? 0.7 : 0.42) * (0.72 + variation * 0.28),
    size: 0.0035 + variation * 0.004
  };
}

export function getWinterFlameMotion(elapsedSeconds: number, heating: boolean, index: number): WinterFlameMotion {
  const time = Math.max(0, elapsedSeconds);
  const phase = index * 2.399963229728653;
  const variation = (index * 0.618033988749895) % 1;
  const slow = Math.sin(time * (2.05 + variation * 0.7) + phase);
  const medium = Math.sin(time * (5.1 + variation * 1.8) + phase * 1.71);
  const quick = Math.sin(time * (9.3 + variation * 2.7) + phase * 2.37);
  const heightFlicker = slow * 0.075 + medium * 0.055 + quick * 0.025;
  const swayWave = Math.sin(time * (2.2 + variation * 0.8) + phase * 1.2)
    + Math.sin(time * (4.7 + variation) + phase * 2.1) * 0.36;

  return {
    height: (heating ? 1.32 : 0.9) * (1 + heightFlicker),
    width: 0.92 + medium * 0.09 + quick * 0.035,
    sway: swayWave * 0.008,
    tilt: (slow * 0.06 + quick * 0.035),
    opacity: Math.min(1, (heating ? 0.91 : 0.73) + medium * 0.055 + quick * 0.025)
  };
}
