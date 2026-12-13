import { onBeforeUnmount, watch, type Ref } from 'vue';

type Axis = 'x' | 'y' | 'lightX' | 'lightY' | 'backgroundX' | 'backgroundY' | 'intensity';
const neutral = (): Record<Axis, number> => ({ x: 0, y: 0, lightX: 50, lightY: 50, backgroundX: 50, backgroundY: 50, intensity: 0 });
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Only an explicitly opened card gets pointer listeners or a spring animation loop. */
export function useCardHolo(host: Ref<HTMLElement | undefined>, enabled: Ref<boolean>, reduced: Readonly<Ref<boolean>>) {
  let current = neutral();
  let target = neutral();
  let velocity = neutral();
  const axes = Object.keys(current) as Axis[];
  for (const axis of axes) velocity[axis] = 0;
  let frame: number | undefined;
  let previousTime = 0;
  let returning = false;

  function paint() {
    const style = host.value?.style;
    if (!style) return;
    const value = (axis: Axis) => Number(current[axis].toFixed(3));
    style.setProperty('--holo-rotate-x', `${value('x')}deg`);
    style.setProperty('--holo-rotate-y', `${value('y')}deg`);
    style.setProperty('--holo-pointer-x', `${value('lightX')}%`);
    style.setProperty('--holo-pointer-y', `${value('lightY')}%`);
    style.setProperty('--holo-background-x', `${value('backgroundX')}%`);
    style.setProperty('--holo-background-y', `${value('backgroundY')}%`);
    style.setProperty('--holo-intensity', String(Number(clamp(current.intensity, 0, 1).toFixed(3))));
    style.setProperty('--holo-distance', String(Number(clamp(Math.hypot(current.lightX - 50, current.lightY - 50) / 50, 0, 1).toFixed(3))));
  }
  function stop() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    previousTime = 0;
  }
  function reset() {
    stop();
    current = neutral(); target = neutral();
    for (const axis of axes) velocity[axis] = 0;
    // Static cards never acquire inline animation state.
    for (const property of ['rotate-x', 'rotate-y', 'pointer-x', 'pointer-y', 'background-x', 'background-y', 'intensity', 'distance']) {
      host.value?.style.removeProperty(`--holo-${property}`);
    }
    host.value?.classList.remove('holo-tracking');
  }
  function animate(time: number) {
    frame = undefined;
    if (!enabled.value || reduced.value) { reset(); return; }
    const delta = previousTime ? clamp((time - previousTime) / 16.667, .25, 2) : 1;
    previousTime = time;
    let settled = true;
    for (const axis of axes) {
      velocity[axis] += (target[axis] - current[axis]) * (returning ? .035 : .066) * delta;
      velocity[axis] *= Math.pow(returning ? .76 : .75, delta);
      current[axis] += velocity[axis] * delta;
      if (Math.abs(target[axis] - current[axis]) > .005 || Math.abs(velocity[axis]) > .005) settled = false;
    }
    if (settled) {
      current = { ...target };
      for (const axis of axes) velocity[axis] = 0;
    }
    paint();
    if (!settled) frame = requestAnimationFrame(animate);
    else if (returning) reset();
    else previousTime = 0;
  }
  function start() {
    if (frame === undefined) frame = requestAnimationFrame(animate);
  }
  function move(event: PointerEvent) {
    if (!enabled.value || reduced.value || !host.value) return;
    const rect = host.value.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = clamp((event.clientX - rect.left) / rect.width * 100, 0, 100);
    const y = clamp((event.clientY - rect.top) / rect.height * 100, 0, 100);
    returning = false;
    target = { x: (50 - y) / 3.5, y: (x - 50) / 3.5, lightX: x, lightY: y, backgroundX: 37 + x * .26, backgroundY: 33 + y * .34, intensity: 1 };
    host.value.classList.add('holo-tracking');
    start();
  }
  function leave() {
    if (!enabled.value || reduced.value) { reset(); return; }
    returning = true;
    target = neutral();
    start();
  }
  const stopWatching = watch([host, enabled, reduced], ([element, active, lessMotion], _previous, cleanup) => {
    reset();
    if (!element || !active || lessMotion) return;
    element.addEventListener('pointermove', move, { passive: true });
    element.addEventListener('pointerleave', leave);
    element.addEventListener('pointercancel', leave);
    element.addEventListener('pointerup', touchEnd);
    window.addEventListener('blur', reset);
    cleanup(() => {
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerleave', leave);
      element.removeEventListener('pointercancel', leave);
      element.removeEventListener('pointerup', touchEnd);
      window.removeEventListener('blur', reset);
      reset();
    });
  }, { flush: 'post' });
  function touchEnd(event: PointerEvent) { if (event.pointerType !== 'mouse') leave(); }
  onBeforeUnmount(() => { stopWatching(); reset(); });
  return { reset };
}
