<!-- 场景树里的一个 entity：按毫米尺寸绘制当前面，再画出它露出的槽位和里面的东西。 -->
<template>
  <div
    class="ocstate-node"
    :class="{ 'is-placeholder': node.placeholder, 'is-missing': !src || failed, 'is-selected': isSelected }"
    :style="nodeStyle"
    :data-entity="node.id"
  >
    <img v-if="src && !failed" class="ocstate-node__image" :src="src" alt="" draggable="false" @error="failed = true" />
    <div
      v-for="slot in node.slots"
      :key="slot.name"
      class="ocstate-node__slot"
      :class="{ 'is-revealed': isSelected }"
      :style="slotStyle(slot)"
    >
      <OcstateNodeView
        v-for="child in slot.children"
        :key="child.id"
        :node="child"
        :selected="selected"
        :resolve-image="resolveImage"
      />
      <span v-if="slot.arrange === 'stack' && slot.children.length > 1" class="ocstate-node__count">
        {{ slot.children.length }}
      </span>
      <span v-if="isSelected" class="ocstate-node__slot-name">{{ slot.name }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, type CSSProperties } from 'vue'
import type { OcstateSceneNode, OcstateSceneSlot } from '../../entities/ocstate/ocstateScene'

defineOptions({ name: 'OcstateNodeView' })
const props = defineProps<{ node: OcstateSceneNode; selected: string | null; resolveImage: (path: string) => string }>()

const isSelected = computed(() => props.node.id === props.selected)
const failed = ref(false)
const src = computed(() => (props.node.image ? props.resolveImage(props.node.image) : ''))
watch(src, () => { failed.value = false })

const nodeStyle = computed<CSSProperties>(() => ({
  left: `${props.node.x}px`,
  top: `${props.node.y}px`,
  width: `${props.node.w}px`,
  height: `${props.node.h}px`,
  ...(props.node.rotation && { transform: `rotate(${props.node.rotation}deg)` }),
}))

const slotStyle = (slot: OcstateSceneSlot): CSSProperties => ({
  left: `${slot.x}px`,
  top: `${slot.y}px`,
  width: `${slot.w}px`,
  height: `${slot.h}px`,
})
</script>

<style scoped>
/*
 * 世界坐标里 1px 就是 1mm，由外层整体缩放；外层给出 `--ocstate-zoom`（屏幕像素 / 毫米）。
 * 框线、数字角标和槽位名除以它，在屏幕上保持固定大小，不随缩放变。
 * 框线用贴在盒子内侧的伪元素画，不用 outline：WebKit 缩放时不重画盒子外面的 outline，会留下残影。
 */
.ocstate-node {
  position: absolute;
}

.ocstate-node.is-missing::after,
.ocstate-node.is-placeholder::after,
.ocstate-node.is-selected::after,
.ocstate-node__slot.is-revealed::before {
  content: "";
  position: absolute;
  inset: 0;
  border: calc(1px / var(--ocstate-zoom)) solid var(--oc-border-muted);
  pointer-events: none;
}

.ocstate-node.is-placeholder::after {
  border-style: dashed;
  border-color: var(--oc-border-accent);
}

.ocstate-node.is-selected {
  z-index: 1;
}

.ocstate-node.is-selected::after {
  border: calc(2px / var(--ocstate-zoom)) solid var(--oc-border-accent);
}

.ocstate-node__image {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
}

.ocstate-node__slot {
  position: absolute;
}

/* 选中时框出它露出的槽位，角上标槽位名 */
/* 槽位框用 ::before，画在里面的东西下面 */
.ocstate-node__slot.is-revealed::before {
  border-style: dashed;
  border-color: var(--oc-border-accent);
}

.ocstate-node__slot-name {
  position: absolute;
  z-index: 2;
  left: 0;
  bottom: 100%;
  padding: 0 var(--oc-space-2xs);
  border-radius: var(--oc-radius-control);
  background: var(--oc-bg-accent);
  color: var(--oc-accent-fg);
  font-size: var(--oc-text-xs);
  line-height: 1.5;
  white-space: nowrap;
  transform: scale(calc(1 / var(--ocstate-zoom)));
  transform-origin: left bottom;
  pointer-events: none;
}

.ocstate-node__count {
  position: absolute;
  z-index: 2;
  right: 0;
  bottom: 0;
  padding: 0 var(--oc-space-2xs);
  border-radius: var(--oc-radius-control);
  background: var(--oc-bg-modal-backdrop);
  color: var(--oc-fg-default);
  font-size: var(--oc-text-xs);
  line-height: 1.5;
  white-space: nowrap;
  transform: scale(calc(1 / var(--ocstate-zoom)));
  transform-origin: right bottom;
  pointer-events: none;
}
</style>
