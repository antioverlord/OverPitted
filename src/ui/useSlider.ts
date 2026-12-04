// 一个滑块在选项之间移动：静止位置直接写入，位移用 transform 的 FLIP 动画，不触发布局。
import { onBeforeUnmount, onMounted, watch, type Ref, type WatchSource } from "vue";
import { reducedMotion } from "../stores/env";
import { EASE_OUT } from "./motion";

interface Box { x: number; y: number; w: number; h: number }
const SLIDE_MS = 380;
const at = (b: Box) => `translate(${b.x}px, ${b.y}px)`;

/** `track` 必须是 `.on` 选项的 offsetParent。 */
export function useSlider(track: Ref<HTMLElement | undefined>, thumb: Ref<HTMLElement | undefined>, active: WatchSource): void {
  let last: Box | null = null;

  function place(animate: boolean) {
    const option = track.value?.querySelector<HTMLElement>(".on");
    const el = thumb.value;
    if (!el || !option?.offsetWidth) return;
    const to = { x: option.offsetLeft, y: option.offsetTop, w: option.offsetWidth, h: option.offsetHeight };
    const from = last;
    last = to;
    el.style.opacity = "1";
    el.style.width = `${to.w}px`;
    el.style.height = `${to.h}px`;
    el.style.transform = at(to);
    if (!animate || !from || reducedMotion.value) return;
    el.animate(
      [{ transform: `${at(from)} scaleX(${from.w / to.w})` }, { transform: at(to) }],
      { duration: SLIDE_MS, easing: EASE_OUT },
    );
  }

  const observer = new ResizeObserver(() => place(false));
  watch(active, () => place(true), { flush: "post" });
  onMounted(() => {
    place(false);
    if (track.value) observer.observe(track.value);
    void document.fonts?.ready.then(() => place(false));
  });
  onBeforeUnmount(() => observer.disconnect());
}
