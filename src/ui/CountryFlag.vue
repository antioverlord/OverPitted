<script setup lang="ts">
import { computed } from 'vue';
import { flagForCountry, flagForRace } from '../data/country-flags';
import type { FlagRace } from '../data/country-flags';

const props = defineProps<{ race?: FlagRace; year?: number; country?: string }>();
const flag = computed(() => props.race ? flagForRace(props.race, props.year) : flagForCountry(props.country));
</script>

<template>
  <img v-if="flag" class="country-flag" :src="flag.src" :alt="`${flag.name}国旗`" :title="flag.name" width="18" height="18" decoding="async" />
</template>

<style scoped>
.country-flag {
  display: inline-block;
  flex: 0 0 auto;
  width: 18px;
  height: 18px;
  /* The SVG is designed as a circle; keep its full composition at any size. */
  object-fit: contain;
  border-radius: 50%;
  box-shadow: 0 0 0 1px rgb(128 128 128 / 28%);
  vertical-align: -1px;
}
</style>
