<!-- Shared structured-shortcut renderer. Callers own only the surrounding layout. -->
<template>
  <span class="oc-shortcut" :aria-hidden="decorative || undefined">
    <OcKey v-for="(part, index) in parts" :key="index">{{ part }}</OcKey>
  </span>
</template>

<script setup lang="ts">
import OcKey from './OcKey.vue'

defineOptions({ name: 'OcShortcut' })

defineProps<{
  parts: readonly string[]
  decorative?: boolean
}>()
</script>

<style scoped>
.oc-shortcut {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: var(--oc-space-2xs);
}
</style>
