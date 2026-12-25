<!-- 场景树里的一个 entity：按毫米尺寸绘制当前面，再画出它露出的槽位里的东西和每一摞的数量，以及不给别人看的槽位和主人是谁。选中框和拖动提示由 OcstateOverlay 画。 -->
<template>
  <div
    class="ocstate-node"
    :class="{ 'is-placeholder': node.placeholder, 'is-missing': !node.image || failed }"
    :style="nodeStyle"
    :data-entity="node.id"
  >
    <img v-if="node.image && !failed" class="ocstate-node__image" :src="node.image" alt="" draggable="false" @error="failed = true" />
    <template v-if="closed.length">
      <div v-for="slot in closed" :key="slot.name" class="ocstate-node__closed" :class="{ 'is-mine': isMine }"
        :style="{ left: `${slot.x}px`, top: `${slot.y}px`, width: `${slot.w}px`, height: `${slot.h}px` }">
        <span v-if="slot.count" class="ocstate-node__total" :style="{ fontSize: `${Math.min(slot.w, slot.h) * 0.4}px` }">
          {{ slot.count }}
        </span>
      </div>
      <span v-if="seat" class="ocstate-node__player" :class="{ 'is-mine': isMine }">{{ seat.describe(node.player) }}</span>
    </template>
    <div v-for="slot in node.slots" :key="slot.name" class="ocstate-node__slot" :style="{ left: `${slot.x}px`, top: `${slot.y}px` }">
      <OcstateNodeView v-for="child in slot.children.filter(({ covered }) => !covered)" :key="child.id" :node="child" />
      <span v-for="(pile, index) in slot.piles" :key="index" class="ocstate-node__count"
        :style="{ left: `${pile.x}px`, top: `${pile.y}px` }">
        {{ pile.count }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref, watch, type CSSProperties } from 'vue'
import type { OcstateSceneNode } from '../../entities/ocstate/ocstateScene'
import { SEAT_KEY } from './ocstateBoard'

defineOptions({ name: 'OcstateNodeView' })
const props = defineProps<{ node: OcstateSceneNode }>()

const seat = inject(SEAT_KEY, undefined)
const closed = computed(() => props.node.slots.filter(({ view }) => view))
const isMine = computed(() => seat !== undefined && props.node.player === seat.you)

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
 * 框线和数字角标除以它，在屏幕上就不随缩放变。
 * 框线一律用内侧的 box-shadow 画：border 不足 1 像素会被浏览器补成 1 像素，放大后变粗；
 * outline，或者按屏幕大小画好再整个缩回来，WebKit 缩放和平移时都擦不干净，会留下残影。
 */
.ocstate-node {
  position: absolute;
}

.ocstate-node.is-missing::before {
  content: "";
  position: absolute;
  inset: 0;
  background: color-mix(in srgb, var(--oc-fg-default) 5%, transparent);
  box-shadow: inset 0 0 0 calc(var(--oc-border-width) / var(--ocstate-zoom)) var(--oc-border-strong);
  pointer-events: none;
}

.ocstate-node.is-placeholder::before {
  box-shadow: inset 0 0 0 calc(var(--oc-border-width) / var(--ocstate-zoom)) var(--oc-border-accent);
}

.ocstate-node__image {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
}

/*
 * 只有 WebKit 认得这个字体名。它每次重画都重新解码图片，牌一多就卡；给每张牌面单独一层就不用重画。
 * 层按自己的 CSS 尺寸存像素，所以先放大到需要的精细程度再缩回来。
 */
@supports (font: -apple-system-body) {
  .is-layered .ocstate-node__image {
    right: auto;
    bottom: auto;
    width: calc(100% * var(--ocstate-detail));
    height: calc(100% * var(--ocstate-detail));
    transform: scale(calc(1 / var(--ocstate-detail)));
    transform-origin: 0 0;
    will-change: transform;
  }
}

/* 不给别人看的槽位，画在里面的东西下面；自己的突出 */
.ocstate-node__closed {
  position: absolute;
  display: flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--oc-fg-default) 3%, transparent);
  box-shadow: inset 0 0 0 calc(var(--oc-border-width) / var(--ocstate-zoom)) var(--oc-border-strong);
}

.ocstate-node__closed.is-mine {
  background: var(--oc-bg-accent-subtle);
  box-shadow: inset 0 0 0 calc(var(--oc-border-width) / var(--ocstate-zoom)) var(--oc-border-accent);
}

.ocstate-node__total {
  color: var(--oc-fg-muted);
  line-height: 1;
}

.ocstate-node__player {
  position: absolute;
  top: 0;
  left: 0;
  padding: var(--oc-space-2xs) var(--oc-space-xs);
  color: var(--oc-fg-muted);
  font-size: var(--oc-text-xs);
  line-height: 1.5;
  white-space: nowrap;
  transform: scale(calc(1 / var(--ocstate-zoom)));
  transform-origin: left top;
}

.ocstate-node__player.is-mine {
  color: var(--oc-fg-accent);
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
