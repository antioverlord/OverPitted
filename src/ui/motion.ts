import { reducedMotion } from "../stores/env";

export const EASE_OUT = "cubic-bezier(0.16, 1, 0.3, 1)";
export const EASE_IN_OUT = "cubic-bezier(0.76, 0, 0.24, 1)";

const RISE_MS = 360;
const RISE_STEP_MS = 18;
const RISE_MAX_STEPS = 10;

export function nextFrame(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const frame = requestAnimationFrame(() => {
      signal?.removeEventListener("abort", cancel);
      resolve();
    });
    const cancel = () => {
      cancelAnimationFrame(frame);
      resolve();
    };
    signal?.addEventListener("abort", cancel, { once: true });
  });
}

/** 把 scope 里带 [data-rise] 的元素依次升起：页面换好之后调用一次。 */
export function rise(scope: Element | null | undefined, view: Element | null | undefined = scope, delay = 0): void {
  if (!scope || !view || reducedMotion.value) return;
  const box = view.getBoundingClientRect();
  let i = 0;
  for (const el of scope.querySelectorAll<HTMLElement>("[data-rise]")) {
    const r = el.getBoundingClientRect();
    if (r.top > box.bottom) break;
    if (r.bottom < box.top) continue;
    el.animate(
      [{ opacity: 0, transform: "translate(-12px, 18px)" }, { opacity: 1, transform: "none" }],
      { duration: RISE_MS, delay: delay + Math.min(i++, RISE_MAX_STEPS) * RISE_STEP_MS, easing: EASE_OUT, fill: "backwards" },
    );
  }
}
