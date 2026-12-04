import { readonly, ref } from "vue";

/** 系统是否要求减少动效（对应 CSS 的 prefers-reduced-motion）。 */
const query = typeof window !== "undefined" && window.matchMedia
  ? window.matchMedia("(prefers-reduced-motion: reduce)")
  : null;
const reduced = ref(query?.matches ?? false);
query?.addEventListener?.("change", (e) => {
  reduced.value = e.matches;
});

export const reducedMotion = readonly(reduced);

/** 视口尺寸，面板按它计算大小与居中位置。 */
export const viewport = ref({ w: typeof window === "undefined" ? 1280 : window.innerWidth, h: typeof window === "undefined" ? 800 : window.innerHeight });

if (typeof window !== "undefined") {
  const resize = () => {
    viewport.value = { w: window.innerWidth, h: window.innerHeight };
  };
  window.addEventListener("resize", resize);
}
