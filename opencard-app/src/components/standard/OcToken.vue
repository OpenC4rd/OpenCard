<!-- 输入框里的一个标签：文字和移除按钮。 -->
<template>
  <span class="oc-token">
    <OcIcon v-if="icon" :name="icon" size="sm" tone="muted" />
    <span class="oc-token__text">{{ text }}</span>
    <OcButton icon-only size="sm" icon="mdiClose" :data-tooltip="removeText" :aria-label="removeText"
      :disabled="disabled" @click="emit('remove')" />
  </span>
</template>

<script setup lang="ts">
import type { IconToken } from '../../shared/ui/icon/iconRegistry'
import OcButton from '../base/OcButton.vue'
import OcIcon from '../base/OcIcon.vue'

defineOptions({ name: 'OcToken' })

defineProps<{ text: string; removeText: string; icon?: IconToken; disabled?: boolean }>()
const emit = defineEmits<{ remove: [] }>()
</script>

<style scoped>
.oc-token {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  min-width: 0;
  gap: var(--oc-space-2xs);
  padding-inline-start: var(--oc-space-xs);
  border-radius: var(--oc-radius-control);
  background-image: var(--oc-overlay-hover);
  color: var(--oc-fg-default);
  font-size: var(--oc-text-base);
}

.oc-token__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
