<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import type { CollectibleCard } from '../data/gacha';
import effectsCatalog from '../data/card-effects.json';
import { reducedMotion } from '../stores/env';
import { useCardHolo } from './use-card-holo';
import './card-holo.css';

interface FaceEffects { width: number; height: number; imageVersion?: string; signatureMask?: string; signatureVersion?: string; signatureBox?: [number, number, number, number] }
const props = withDefaults(defineProps<{
  card: CollectibleCard;
  alt?: string;
  loading?: 'lazy' | 'eager';
  effectsActive?: boolean;
  subdued?: boolean;
  animated?: boolean;
  interactive?: boolean;
  presentation?: 'native' | 'portrait';
}>(), { loading: 'lazy', effectsActive: true, subdued: false, animated: true, interactive: false, presentation: 'native' });
const emit = defineEmits<{ load: [event: Event]; error: [event: Event] }>();
const host = ref<HTMLElement>();
const loaded = ref(false);
const visible = ref(false);
const documentVisible = ref(true);
const naturalSize = ref({ width: 0, height: 0 });
const metadata = computed(() => (effectsCatalog as unknown as Record<string, FaceEffects>)[props.card.id]);
const faceUrl = computed(() => metadata.value?.imageVersion ? `${props.card.image}?v=${metadata.value.imageVersion}` : props.card.image);
const maskUrl = computed(() => metadata.value?.signatureVersion ? `${metadata.value.signatureMask}?v=${metadata.value.signatureVersion}` : metadata.value?.signatureMask);
const width = computed(() => metadata.value?.width || naturalSize.value.width || (props.card.orientation === 'landscape' ? 7 : 5));
const height = computed(() => metadata.value?.height || naturalSize.value.height || (props.card.orientation === 'landscape' ? 5 : 7));
const portraitTurned = computed(() => props.presentation === 'portrait' && width.value > height.value);
const hostSize = ref({ width: 0, height: 0 });
const planeStyle = computed(() => portraitTurned.value && hostSize.value.width > 0 && hostSize.value.height > 0
  ? { width: `${hostSize.value.height}px`, height: `${hostSize.value.width}px` } : undefined);
const foil = computed(() => props.card.rarity === 'uncommon');
const signature = computed(() => !!metadata.value?.signatureMask);
const showEffects = computed(() => props.effectsActive && loaded.value && (foil.value || signature.value));
const paused = computed(() => !props.animated || !visible.value || !documentVisible.value);
const interactionEnabled = computed(() => props.interactive && props.effectsActive && props.animated && loaded.value && visible.value && documentVisible.value && !props.subdued);
const { reset: resetHolo } = useCardHolo(host, interactionEnabled, reducedMotion);
const showMaterial = computed(() => props.effectsActive && loaded.value && (props.card.rarity !== 'common' || props.interactive));
const showTexture = computed(() => props.card.rarity === 'rare' || props.card.rarity === 'epic');
const materialStyle = computed(() => {
  const planeWidth = portraitTurned.value ? hostSize.value.height : hostSize.value.width;
  const planeHeight = portraitTurned.value ? hostSize.value.width : hostSize.value.height;
  const scale = Math.min(planeWidth / width.value, planeHeight / height.value);
  const paintWidth = width.value * scale;
  const paintHeight = height.value * scale;
  return { width: `${paintWidth}px`, height: `${paintHeight}px`, left: `${(planeWidth - paintWidth) / 2}px`, top: `${(planeHeight - paintHeight) / 2}px` };
});
watch(() => props.card.id, resetHolo);
const id = `face-${useId().replace(/[^a-z0-9_-]/gi, '')}`;
const signatureBounds = computed(() => {
  const [x, y, w, h] = metadata.value?.signatureBox ?? [0, 0, width.value, height.value];
  const padding = Math.max(width.value, height.value) * .035;
  return { x: x - padding, y: y - padding, width: w + padding * 2, height: h + padding * 2 };
});
const sparkle = 'M0 -8 L1.8 -1.8 L8 0 L1.8 1.8 L0 8 L-1.8 1.8 L-8 0 L-1.8 -1.8 Z';
function onLoad(event: Event) {
  const image = event.target as HTMLImageElement;
  naturalSize.value = { width: image.naturalWidth, height: image.naturalHeight };
  loaded.value = true;
  emit('load', event);
}
function onError(event: Event) { loaded.value = false; emit('error', event); }
watch(() => props.card.image, () => { loaded.value = false; naturalSize.value = { width: 0, height: 0 }; });
let observer: IntersectionObserver | undefined;
let sizeObserver: ResizeObserver | undefined;
let mounted = false;
function measureHost() {
  if (host.value) hostSize.value = { width: host.value.clientWidth, height: host.value.clientHeight };
}
function observePortraitSize() {
  sizeObserver?.disconnect(); sizeObserver = undefined;
  window.removeEventListener('resize', measureHost);
  hostSize.value = { width: 0, height: 0 };
  if (!mounted || !host.value) return;
  measureHost();
  if (typeof ResizeObserver !== 'undefined') {
    sizeObserver = new ResizeObserver(entries => {
      const entry = entries.find(value => value.target === host.value);
      if (entry) hostSize.value = { width: entry.contentRect.width, height: entry.contentRect.height };
    });
    sizeObserver.observe(host.value);
  } else window.addEventListener('resize', measureHost);
}
watch([portraitTurned, () => props.card.id], observePortraitSize, { flush: 'post' });
const checkDocument = () => { documentVisible.value = document.visibilityState !== 'hidden'; };
onMounted(() => {
  mounted = true;
  observePortraitSize();
  checkDocument();
  document.addEventListener('visibilitychange', checkDocument);
  if (typeof IntersectionObserver !== 'undefined' && host.value) {
    observer = new IntersectionObserver(entries => { visible.value = entries.some(entry => entry.isIntersecting); }, { rootMargin: '40px' });
    observer.observe(host.value);
  } else visible.value = true;
});
onBeforeUnmount(() => {
  mounted = false;
  observer?.disconnect();
  sizeObserver?.disconnect();
  window.removeEventListener('resize', measureHost);
  document.removeEventListener('visibilitychange', checkDocument);
});
</script>

<template>
  <span ref="host" class="card-face" :class="{ 'has-foil': foil, 'has-signature': signature, 'effects-paused': paused, 'is-subdued': subdued, 'portrait-turned': portraitTurned, 'holo-interactive': interactionEnabled && !reducedMotion }" :data-rarity="card.rarity" :data-interactive="interactive" :data-presentation="presentation" :data-turned="portraitTurned">
    <span class="card-face-rotator">
    <span class="card-face-plane" :style="planeStyle">
    <img class="card-face-image" :src="faceUrl" :alt="alt ?? `${card.driver} · ${card.name}`" :loading="loading" decoding="async" draggable="false" @load="onLoad" @error="onError" />
    <span v-if="showMaterial" class="card-face-material" :style="materialStyle" aria-hidden="true">
      <span class="card-material-shine"></span><span v-if="showTexture" class="card-material-texture"></span><span class="card-material-glare"></span>
    </span>
    <svg v-if="showEffects" class="card-face-effects" :viewBox="`0 0 ${width} ${height}`" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
      <defs>
        <clipPath :id="`${id}-card`"><rect width="100%" height="100%" /></clipPath>
        <linearGradient :id="`${id}-spectrum`" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#83edff" stop-opacity="0" />
          <stop offset=".3" stop-color="#96ffdf" stop-opacity=".45" />
          <stop offset=".48" stop-color="#c8c3ff" stop-opacity=".7" />
          <stop offset=".62" stop-color="#ffbce5" stop-opacity=".5" />
          <stop offset="1" stop-color="#ffe0a0" stop-opacity="0" />
        </linearGradient>
        <linearGradient :id="`${id}-beam`" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#c9fbff" stop-opacity="0" />
          <stop offset=".43" stop-color="#c9fbff" stop-opacity="0" />
          <stop offset=".5" stop-color="#e5faff" stop-opacity=".8" />
          <stop offset=".55" stop-color="#f3c8ff" stop-opacity=".45" />
          <stop offset=".66" stop-color="#c9fbff" stop-opacity="0" />
          <stop offset="1" stop-color="#c9fbff" stop-opacity="0" />
        </linearGradient>
        <filter v-if="signature" :id="`${id}-ink-glow`" filterUnits="userSpaceOnUse" :x="signatureBounds.x" :y="signatureBounds.y" :width="signatureBounds.width" :height="signatureBounds.height" color-interpolation-filters="sRGB">
          <feGaussianBlur :stdDeviation="Math.max(width, height) * .0045" />
        </filter>
      </defs>
      <g :clip-path="`url(#${id}-card)`">
        <g v-if="foil" data-testid="card-foil" class="foil-layer">
          <rect class="foil-spectrum" width="100%" height="100%" :fill="`url(#${id}-spectrum)`" />
          <rect class="foil-beam" :x="-width * .5" :y="-height * .5" :width="width * 2" :height="height * 2" :fill="`url(#${id}-beam)`" />
          <g class="foil-sparkles" fill="#e8fcff">
            <path class="sparkle sparkle-one" :d="sparkle" :transform="`translate(${width * .14} ${height * .18}) scale(${width / 600})`" />
            <path class="sparkle sparkle-two" :d="sparkle" :transform="`translate(${width * .84} ${height * .43}) scale(${width / 780})`" />
            <path class="sparkle sparkle-three" :d="sparkle" :transform="`translate(${width * .28} ${height * .81}) scale(${width / 880})`" />
          </g>
        </g>
        <g v-if="signature" data-testid="signature-glow" class="signature-layer">
          <image class="signature-halo" :href="maskUrl" x="0" y="0" :width="width" :height="height" :filter="`url(#${id}-ink-glow)`" />
          <image class="signature-ink" :href="maskUrl" x="0" y="0" :width="width" :height="height" />
        </g>
      </g>
    </svg>
    </span>
    </span>
  </span>
</template>

<style scoped>
.card-face { position: relative; display: block; width: 100%; height: 100%; min-width: 0; isolation: isolate; }
.card-face-plane { position: relative; display: block; width: 100%; height: 100%; }
/* Keep the complete image and its effects in one coordinate plane. Only portrait slots turn it. */
.portrait-turned { container-type: size; }
.portrait-turned .card-face-plane { position: absolute; top: 50%; left: 50%; width: 100cqh; height: 100cqw; transform: translate(-50%, -50%) rotate(90deg); transform-origin: center; }
.card-face-image { display: block; width: 100%; height: 100%; object-fit: contain; }
.card-face-effects { position: absolute; inset: 0; display: block; width: 100%; height: 100%; pointer-events: none; overflow: hidden; }
.foil-layer { mix-blend-mode: screen; }
.foil-spectrum { opacity: .17; }
.foil-beam { opacity: .33; transform-box: fill-box; transform-origin: center; animation: foil-pass 7.8s ease-in-out infinite; }
.sparkle { opacity: .15; animation: foil-spark 5.7s ease-in-out infinite; }
.sparkle-two { animation-delay: -1.9s; }
.sparkle-three { animation-delay: -3.8s; }
.signature-layer { mix-blend-mode: screen; }
.signature-halo { opacity: .48; animation: signature-breathe 5.2s ease-in-out infinite; }
.signature-ink { opacity: .36; }
.card-face.holo-tracking .foil-spectrum { opacity: .24; }
.card-face.holo-tracking .signature-ink { opacity: .48; }
.effects-paused .foil-beam, .effects-paused .sparkle, .effects-paused .signature-halo { animation-play-state: paused; }
.is-subdued .card-face-image { filter: saturate(.35) brightness(.58); }
.is-subdued .card-face-effects { opacity: .45; }
@keyframes foil-pass {
  0%, 14% { transform: translateX(-58%) rotate(-18deg); opacity: 0; }
  30% { opacity: .33; }
  65% { transform: translateX(45%) rotate(-18deg); opacity: .33; }
  79%, 100% { transform: translateX(58%) rotate(-18deg); opacity: 0; }
}
@keyframes foil-spark { 0%, 19%, 62%, 100% { opacity: .07; } 34%, 46% { opacity: .66; } }
@keyframes signature-breathe { 0%, 100% { opacity: .3; } 50% { opacity: .62; } }
@media (prefers-reduced-motion: reduce) {
  .foil-beam, .sparkle, .signature-halo { animation: none !important; }
  .foil-beam { transform: rotate(-18deg); opacity: .14; }
  .sparkle { opacity: .3; }
  .signature-halo { opacity: .38; }
}
</style>
