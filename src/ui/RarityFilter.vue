<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId } from 'vue';
import { RARITIES } from '../data/gacha';
import RarityText from './RarityText.vue';

const model = defineModel<string>({ default: 'all' });
const options = [{ id: 'all', label: '全部稀有度', color: 'var(--ink-2)' }, ...RARITIES];
const selected = computed(() => options.find(option => option.id === model.value) ?? options[0]!);
const root = ref<HTMLElement>();
const trigger = ref<HTMLButtonElement>();
const list = ref<HTMLElement>();
const open = ref(false);
const active = ref(0);
const id = `rarity-filter-${useId()}`;

async function focusOption(index: number) {
  active.value = Math.max(0, Math.min(options.length - 1, index));
  await nextTick();
  list.value?.querySelectorAll<HTMLButtonElement>('[role="option"]')[active.value]?.focus();
}
function show(index = options.indexOf(selected.value)) {
  open.value = true;
  void focusOption(index);
}
function close(restoreFocus = false) {
  open.value = false;
  if (restoreFocus) trigger.value?.focus();
}
function choose(index: number) {
  model.value = options[index]!.id;
  close(true);
}
function onKeydown(event: KeyboardEvent) {
  switch (event.key) {
    case 'ArrowDown':
    case 'ArrowUp':
      event.preventDefault();
      if (!open.value) show();
      else void focusOption(active.value + (event.key === 'ArrowDown' ? 1 : -1));
      break;
    case 'Home':
    case 'End':
      event.preventDefault();
      if (!open.value) show(event.key === 'Home' ? 0 : options.length - 1);
      else void focusOption(event.key === 'Home' ? 0 : options.length - 1);
      break;
    case 'Enter':
    case ' ':
      event.preventDefault();
      if (open.value) choose(active.value);
      else show();
      break;
    case 'Escape':
      if (open.value) { event.preventDefault(); event.stopPropagation(); close(true); }
      break;
    case 'Tab':
      // Start native tab navigation at the trigger before removing the focused option.
      if (open.value) close(true);
      break;
  }
}
function onOutsidePointer(event: PointerEvent) {
  if (event.target instanceof Node && !root.value?.contains(event.target)) close();
}
function onFocusout(event: FocusEvent) {
  if (!(event.relatedTarget instanceof Node) || !root.value?.contains(event.relatedTarget)) close();
}
onMounted(() => document.addEventListener('pointerdown', onOutsidePointer));
onBeforeUnmount(() => document.removeEventListener('pointerdown', onOutsidePointer));
</script>

<template>
  <div ref="root" class="rarity-filter" @keydown="onKeydown" @focusout="onFocusout">
    <button ref="trigger" type="button" class="ui-input rarity-trigger" data-testid="gacha-rarity-filter" :data-rarity="selected.id" aria-label="筛选稀有度" :aria-describedby="`${id}-value`" aria-haspopup="listbox" :aria-expanded="open" :aria-controls="`${id}-options`" @click="open ? close() : show()">
      <RarityText :id="`${id}-value`" :rarity="selected.id" />
      <svg class="rarity-chevron" :class="{ expanded: open }" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.5 3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
    </button>
    <div v-if="open" :id="`${id}-options`" ref="list" class="rarity-options" role="listbox" aria-label="稀有度">
      <button v-for="(option, index) in options" :key="option.id" type="button" class="rarity-option" role="option" :data-rarity="option.id" :aria-selected="model === option.id" :tabindex="active === index ? 0 : -1" @focus="active = index" @click="choose(index)">
        <RarityText :rarity="option.id" />
        <span v-if="model === option.id" class="rarity-check" aria-hidden="true">✓</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.rarity-filter { position: relative; flex: 0 1 125px; min-width: 116px; }
.rarity-trigger { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; font-size: 11px; text-align: left; cursor: pointer; }
.rarity-chevron { flex: none; color: var(--ink-3); transition: transform .15s ease; }
.rarity-chevron.expanded { transform: rotate(180deg); }
.rarity-options { position: absolute; z-index: 20; top: calc(100% + 6px); left: 0; width: 100%; min-width: 125px; padding: 5px; box-sizing: border-box; border-radius: 10px; background: var(--surface); box-shadow: 0 0 0 1px #77879826, 0 10px 24px #0002; }
.rarity-option { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; min-height: 34px; padding: 0 8px; border: 0; border-radius: 6px; background: transparent; color: var(--ink-2); font: inherit; font-size: 11px; text-align: left; cursor: pointer; }
.rarity-option:hover, .rarity-option:focus, .rarity-option[aria-selected="true"] { background: color-mix(in srgb, var(--ink) 5%, var(--surface)); }
.rarity-option:focus-visible { outline: 2px solid var(--ink-3); outline-offset: -2px; }
.rarity-check { color: var(--ink-3); font-size: 12px; }
@media (prefers-reduced-motion: reduce) { .rarity-chevron { transition: none; } }
</style>
