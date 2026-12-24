<!-- 场景树里的一个 entity：按毫米尺寸绘制当前面，再画出它露出的槽位里的东西和每一摞的数量。选中框和拖动提示由 OcstateOverlay 画。 -->
<template>
  <div
    class="ocstate-node"
    :class="{ 'is-placeholder': node.placeholder, 'is-missing': !node.image || failed }"
    :style="nodeStyle"
    :data-entity="node.id"
  >
    <img v-if="node.image && !failed" class="ocstate-node__image" :src="node.image" alt="" draggable="false" @error="failed = true" />
    <div v-for="slot in node.slots" :key="slot.name" class="ocstate-node__slot" :style="{ left: `${slot.x}px`, top: `${slot.y}px` }">
      <OcstateNodeView v-for="child in slot.children" :key="child.id" :node="child" />
      <span v-for="(pile, index) in slot.piles" :key="index" class="ocstate-node__count"
        :style="{ left: `${pile.x}px`, top: `${pile.y}px` }">
        {{ pile.count }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, type CSSProperties } from 'vue'
import type { OcstateSceneNode } from '../../entities/ocstate/ocstateScene'

defineOptions({ name: 'OcstateNodeView' })
const props = defineProps<{ node: OcstateSceneNode }>()

const failed = ref(false)
watch(() => props.node.image, () => { failed.value = false })

const nodeStyle = computed<CSSProperties>(() => ({
  left: `${props.node.x}px`,
  top: `${props.node.y}px`,
  width: `${props.node.w}px`,
  height: `${props.node.h}px`,
  ...(props.node.rotation && { transform: `rotate(${props.node.rotation}deg)` }),
}))
</script>

<style scoped>
/*
 * 世界坐标里 1px 就是 1mm，由外层整体缩放；外层给出 `--ocstate-zoom`（屏幕像素 / 毫米）。
 * 框线和数字角标按屏幕大小画好，再除以它缩回来，不随缩放变。线宽不能直接除：不足 1 像素会被浏览器补成 1 像素，放大后就变粗。
 * 框线用贴在盒子内侧的伪元素画，不用 outline：WebKit 缩放时不重画盒子外面的 outline，会留下残影。
 */
.ocstate-node {
  position: absolute;
}

.ocstate-node.is-missing::after {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  box-sizing: border-box;
  width: calc(100% * var(--ocstate-zoom));
  height: calc(100% * var(--ocstate-zoom));
  border: var(--oc-border-width) solid var(--oc-border-strong);
  background: color-mix(in srgb, var(--oc-fg-default) 5%, transparent);
  transform: scale(calc(1 / var(--ocstate-zoom)));
  transform-origin: 0 0;
  pointer-events: none;
}

.ocstate-node.is-placeholder::after {
  border-style: dashed;
  border-color: var(--oc-border-accent);
}

.ocstate-node__image {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
}

/* 只用来定位里面的东西，自己不占地方 */
.ocstate-node__slot {
  position: absolute;
}

.ocstate-node__count {
  position: absolute;
  padding: 0 var(--oc-space-2xs);
  border-radius: var(--oc-radius-control);
  background: var(--oc-bg-modal-backdrop);
  color: var(--oc-fg-default);
  font-size: var(--oc-text-xs);
  line-height: 1.5;
  white-space: nowrap;
  transform: translate(-100%, -100%) scale(calc(1 / var(--ocstate-zoom)));
  transform-origin: right bottom;
  pointer-events: none;
}
</style>
