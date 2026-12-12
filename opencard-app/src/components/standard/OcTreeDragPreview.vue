<!-- Internal overlay of OcTree: 从按下的位置指向指针的虚线、线中间的说明（松手后会发生什么、为什么不能放）和跟手的节点卡片。 -->
<template>
  <Teleport to="body">
    <div v-if="preview.node" class="oc-tree-drag"
      :class="{ 'is-denied': !preview.allowed, 'is-closing': preview.closing }" aria-hidden="true">
      <svg v-if="preview.curve" class="oc-tree-drag__curve">
        <path class="oc-tree-drag__line" :d="preview.curve.line" />
        <path
          class="oc-tree-drag__head"
          d="M0 0L-8 -4.5L-8 4.5Z"
          :transform="`translate(${preview.curve.tip.x} ${preview.curve.tip.y}) rotate(${preview.curve.angle})`"
        />
      </svg>
      <div class="oc-tree-drag__node" :class="{ 'is-above': preview.above }" :style="at(preview)">
        <OcVisual v-if="preview.node.visual" class="oc-tree-drag__visual" :visual="preview.node.visual" size="md" />
        <OcText truncate>{{ preview.node.label }}</OcText>
        <span v-if="preview.count > 1" class="oc-number-badge">{{ preview.count }}</span>
      </div>
      <Transition name="oc-tree-drag-label" appear>
        <OcText
          v-if="dragHintsVisible && preview.curve && !preview.closing && (preview.label || !preview.allowed)"
          class="oc-tree-drag__label" size="sm" :tone="preview.allowed ? 'accent' : 'danger'"
          :style="at(preview.curve.middle)"
        >
          {{ preview.label || $t('app.menu.dropDenied') }}
        </OcText>
      </Transition>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import OcText from '../base/OcText.vue'
import OcVisual from '../base/OcVisual.vue'
import { dragHintsVisible, type TreeDragPreview } from './useTreeDrag'

defineOptions({ name: 'OcTreeDragPreview' })
defineProps<{
  /** 拖动中的状态；`node` 为空时什么都不画。 */
  preview: TreeDragPreview
}>()

function at({ x, y }: { x: number; y: number }): Record<string, string> {
  return { '--oc-tree-drag-x': `${x}px`, '--oc-tree-drag-y': `${y}px` }
}
</script>

<style scoped>
/* 落点靠 elementFromPoint 判断，整层都不能挡住命中。 */
.oc-tree-drag {
  position: fixed;
  inset: 0;
  z-index: var(--oc-z-drag-preview);
  overflow: hidden;
  pointer-events: none;
}

.oc-tree-drag__curve {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  fill: none;
  stroke: var(--oc-border-accent);
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.oc-tree-drag__head {
  fill: var(--oc-border-accent);
}

.oc-tree-drag__line {
  stroke-dasharray: 4 5;
  animation: oc-tree-drag-flow calc(var(--oc-duration-quick) * 4) linear infinite;
}

@keyframes oc-tree-drag-flow {
  to { stroke-dashoffset: -9; }
}

.oc-tree-drag.is-denied {
  --oc-border-accent: var(--oc-fg-danger);
}

.oc-tree-drag__node,
.oc-tree-drag__label {
  position: absolute;
  top: 0;
  left: 0;
  border: var(--oc-border-width) solid var(--oc-border-accent);
  border-radius: var(--oc-radius-control);
  background: var(--oc-bg-raised);
  box-shadow: var(--oc-shadow-md);
}

/* 跟手，但不出窗口：百分比是卡片自己的尺寸。 */
.oc-tree-drag__node {
  --oc-tree-drag-top: calc(var(--oc-tree-drag-y) + var(--oc-space-md));
  display: flex;
  align-items: center;
  gap: var(--oc-space-xs);
  max-width: calc(var(--oc-size-lg) * 6);
  padding: var(--oc-space-2xs) var(--oc-space-sm);
  border-color: var(--oc-border-default);
  transform: translate(
    min(calc(var(--oc-tree-drag-x) + var(--oc-space-md)), calc(100vw - 100% - var(--oc-space-sm))),
    clamp(var(--oc-space-sm), var(--oc-tree-drag-top), calc(100vh - 100% - var(--oc-space-sm)))
  );
}

.oc-tree-drag__node.is-above {
  --oc-tree-drag-top: calc(var(--oc-tree-drag-y) - 100% - var(--oc-space-md));
}

.oc-tree-drag.is-denied .oc-tree-drag__node {
  opacity: var(--oc-opacity-disabled);
}

.oc-tree-drag.is-closing .oc-tree-drag__node {
  opacity: 0;
  transition: opacity var(--oc-duration-layout) var(--oc-ease);
}

.oc-tree-drag__label {
  padding: var(--oc-space-2xs) var(--oc-space-sm);
  white-space: nowrap;
  /* 位置用 translate，把 transform 留给出现和消失的缩放。 */
  translate:
    clamp(var(--oc-space-sm), calc(var(--oc-tree-drag-x) - 50%), calc(100vw - 100% - var(--oc-space-sm)))
    calc(var(--oc-tree-drag-y) - 50%);
  transition:
    opacity var(--oc-duration) var(--oc-ease), transform var(--oc-duration) var(--oc-ease),
    color var(--oc-duration-quick) var(--oc-ease), border-color var(--oc-duration-quick) var(--oc-ease);
}

.oc-tree-drag-label-enter-from,
.oc-tree-drag-label-leave-to {
  opacity: 0;
  transform: scale(0.85);
}

.oc-tree-drag__visual {
  flex: none;
  font-size: var(--oc-size-sm);
}

.oc-tree-drag__visual.oc-visual--image {
  width: var(--oc-icon-size-md);
  height: var(--oc-icon-size-md);
  object-fit: contain;
}

@media (prefers-reduced-motion: reduce) {
  .oc-tree-drag__line {
    animation: none;
  }
}
</style>
