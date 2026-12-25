<!-- 牌桌画布的上层：选中框、选中物露出的槽位、拖动时的落点和跟手的样子。只按算好的位置画，拖动时不牵动整桌重绘。 -->
<template>
  <div class="ocstate-overlay">
    <div v-for="frame in frames" :key="frame.key" class="ocstate-overlay__frame" :class="`is-${frame.kind}`" :style="frame.style">
      <span v-if="frame.label" class="ocstate-overlay__label">{{ frame.label }}</span>
    </div>
    <div v-for="hand in hands" :key="hand.by" class="ocstate-overlay__ghost is-remote"
      :style="{ transform: `translate(${hand.x}px, ${hand.y}px)` }">
      <OcstateNodeView v-for="node in hand.nodes" :key="node.id" :node="node" />
      <span class="ocstate-overlay__holder" :style="{ left: `${top(hand).x}px`, top: `${top(hand).y}px` }">{{ hand.name }}</span>
    </div>
    <div v-if="drag" class="ocstate-overlay__ghost" :class="{ 'is-denied': !drag.plan }"
      :style="{ transform: `translate(${drag.point.x}px, ${drag.point.y}px)` }">
      <OcstateNodeView v-for="node in drag.nodes" :key="node.id" :node="node" />
    </div>
    <span v-if="drag && !drag.fromTree && dragHintsVisible" class="ocstate-overlay__hint" :class="{ 'is-denied': !drag.plan }"
      :style="{ left: `${drag.point.x}px`, top: `${drag.point.y}px` }">{{ drag.hint }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed, type CSSProperties } from 'vue'
import type { OcstateSceneSlot } from '../../entities/ocstate/ocstateScene'
import type { Matrix2D } from '../card-rendering/geometry/matrix2d'
import { dragHintsVisible } from '../../components/standard/useTreeDrag'
import type { OcstateHand } from './ocstateBoard'
import OcstateNodeView from './OcstateNodeView.vue'
import { cssMatrix, nodeMatrix, slotKey, type PlacedTable } from './ocstateGeometry'
import type { OcstateDrag } from './useOcstateDrag'

const props = defineProps<{ table: PlacedTable; selected: readonly string[]; drag: OcstateDrag | null; hands: readonly OcstateHand[] }>()
/** 不给别人看的槽位旁边已经写着是谁的了。 */
const labelOf = ({ name, view }: OcstateSceneSlot) => (view ? undefined : name)
/** 名字写在最上面那个的左上方。 */
const top = ({ nodes }: OcstateHand) => nodes[nodes.length - 1]!

interface Frame {
  key: string
  /** 选中的、选中物露出的槽位、松手会放进去的槽位、在槽位里会落在哪。 */
  kind: 'selected' | 'slot' | 'target' | 'landing'
  label?: string
  style: CSSProperties
}

const frames = computed<Frame[]>(() => {
  const { table, selected, drag } = props
  const frame = (kind: Frame['kind'], key: string, matrix: Matrix2D, { w, h }: { w: number; h: number }, label?: string): Frame => ({
    key: `${kind}:${key}`,
    kind,
    label,
    style: {
      width: `${w}px`,
      height: `${h}px`,
      transform: cssMatrix(matrix),
    },
  })
  // 叠在一起的只框最上面那个，不然每层的错位会叠出一圈粗边
  const around = (ids: readonly string[]) => {
    const chosen = new Set(ids)
    const tops = new Map([...table.nodes.values()].filter(({ node }) => chosen.has(node.id))
      .map(placed => [`${placed.parent?.owner}/${placed.parent?.slot.name} ${placed.node.cx} ${placed.node.cy}`, placed]))
    return [...tops.values()].map(({ matrix, node }) => frame('selected', node.id, matrix, node))
  }
  if (drag) {
    if (!drag.plan) return []
    const { target, landing, at, pile } = drag.plan
    return [
      frame('target', slotKey(target.owner, target.slot.name), target.matrix, target.slot, labelOf(target.slot)),
      // 自由摆放时就落在手底下，不用另外标
      ...(at && !pile ? [] : landing.map(node => frame('landing', node.id, nodeMatrix(target.matrix, node), node))),
    ]
  }
  // 只选中一个时才标出它的槽位，多选时框太多看不清
  const only = selected.length === 1 ? table.nodes.get(selected[0]) : undefined
  const slots = only?.node.slots.map(slot => table.slots.get(slotKey(only.node.id, slot.name))!) ?? []
  // 槽位在后，选中框的线才不会穿过槽位名
  return [
    ...around(selected),
    ...slots.map(({ owner, slot, matrix }) => frame('slot', slotKey(owner, slot.name), matrix, slot, labelOf(slot))),
  ]
})
</script>

<style scoped>
/* 和 OcstateNodeView 同一套坐标和框线画法：1px 是 1mm，文字缩回屏幕大小。整层不挡指针。 */
.ocstate-overlay,
.ocstate-overlay * {
  pointer-events: none;
}

/* 桌上的东西飞过去时画在同伴上面，这一层还要再高一点 */
.ocstate-overlay {
  position: absolute;
  z-index: 2;
}

.ocstate-overlay__frame,
.ocstate-overlay__ghost {
  position: absolute;
  top: 0;
  left: 0;
  transform-origin: 0 0;
}

.ocstate-overlay__frame {
  box-shadow: inset 0 0 0 calc(var(--oc-border-width) * 2 / var(--ocstate-zoom)) var(--oc-border-accent);
}

.ocstate-overlay__frame.is-slot {
  box-shadow: inset 0 0 0 calc(var(--oc-border-width) / var(--ocstate-zoom)) var(--oc-border-accent);
}

/* 拿起来的东西浮在桌上；不用滤镜做阴影，WebKit 会按没放大的尺寸画，放大后发糊 */
.ocstate-overlay__ghost {
  will-change: transform;
}

/* 位置一次次传来，中间补平滑 */
.ocstate-overlay__ghost.is-remote {
  transition: transform 60ms linear;
}

.ocstate-overlay__ghost > .ocstate-node {
  box-shadow: 0 calc(3px / var(--ocstate-zoom)) calc(10px / var(--ocstate-zoom)) var(--oc-bg-modal-backdrop);
}

.ocstate-overlay__ghost.is-denied {
  opacity: var(--oc-opacity-disabled);
}

.ocstate-overlay__label,
.ocstate-overlay__holder,
.ocstate-overlay__hint {
  position: absolute;
  padding: 0 var(--oc-space-2xs);
  border-radius: var(--oc-radius-control);
  background: var(--oc-bg-accent);
  color: var(--oc-accent-fg);
  font-size: var(--oc-text-xs);
  line-height: 1.5;
  white-space: nowrap;
}

.ocstate-overlay__label {
  left: 0;
  bottom: 100%;
  transform: scale(calc(1 / var(--ocstate-zoom)));
  transform-origin: left bottom;
}

.ocstate-overlay__holder {
  transform: scale(calc(1 / var(--ocstate-zoom))) translateY(-100%);
  transform-origin: left top;
}

/* 跟在指针右下方 */
.ocstate-overlay__hint {
  transform: scale(calc(1 / var(--ocstate-zoom))) translate(var(--oc-space-md), var(--oc-space-md));
  transform-origin: left top;
}

.ocstate-overlay__hint.is-denied {
  background: var(--oc-bg-raised);
  color: var(--oc-fg-danger);
}
</style>
