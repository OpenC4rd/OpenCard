<!-- 对比视图两侧的版本标签：跟着分隔线走，但不属于它，悬停看全文时不触发拖动。位置由调用方给。 -->
<template>
  <div class="card-comparison-labels" :class="{ 'is-dragging': dragging }">
    <span v-if="beforeLabel" class="card-comparison-labels__before">{{ beforeLabel }}</span>
    <span v-if="afterLabel" class="card-comparison-labels__after">{{ afterLabel }}</span>
  </div>
</template>

<script setup lang="ts">
defineProps<{ beforeLabel?: string, afterLabel?: string, dragging: boolean }>()
</script>

<style scoped>
.card-comparison-labels {
  position: absolute;
  z-index: 0;
  pointer-events: none;
  transition: left var(--oc-duration) var(--oc-ease);
}

.card-comparison-labels.is-dragging { transition: none; }

.card-comparison-labels > span {
  position: absolute;
  top: var(--oc-space-xs);
  max-width: min(38cqw, 280px);
  overflow: hidden;
  color: var(--oc-fg-muted);
  font-family: var(--oc-font-sans);
  font-size: var(--oc-text-base);
  text-overflow: ellipsis;
  white-space: nowrap;
  pointer-events: auto;
}

.card-comparison-labels__before { right: var(--oc-space-xs); }
.card-comparison-labels__after { left: var(--oc-space-xs); }
</style>
