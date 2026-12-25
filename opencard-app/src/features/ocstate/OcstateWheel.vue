<!-- 操作轮盘的样子：一圈图标，中间写着现在指着的是什么。按住和选择由 useOcstateWheel 处理，这里不接指针。 -->
<template>
  <div class="ocstate-wheel" role="menu" :style="{ left: `${x}px`, top: `${y}px` }">
    <svg class="ocstate-wheel__ring" :viewBox="`${-RADIUS} ${-RADIUS} ${RADIUS * 2} ${RADIUS * 2}`" aria-hidden="true">
      <path v-for="(item, index) in items" :key="item.key" class="ocstate-wheel__sector" :class="{ 'is-active': index === active }"
        :d="sector(index)" />
    </svg>
    <span v-for="(item, index) in items" :key="item.key" class="ocstate-wheel__item" :class="{ 'is-active': index === active }"
      role="menuitem" :aria-label="item.title" :style="place(index)">
      <OcIcon v-if="item.icon" :name="item.icon" size="lg" />
    </span>
    <OcText class="ocstate-wheel__title">{{ items[active]?.title ?? idleText }}</OcText>
  </div>
</template>

<script setup lang="ts">
import OcIcon from '../../components/base/OcIcon.vue'
import OcText from '../../components/base/OcText.vue'
import type { OcActionDefinition } from '../../shared/ui/action/action.types'
import { WHEEL_HOLE, WHEEL_RADIUS as RADIUS } from './useOcstateWheel'

/** `x`、`y` 是中心，相对画布；`idleText` 是没指着任何一项时中间写的。 */
const props = defineProps<{ items: readonly OcActionDefinition[]; active: number; x: number; y: number; idleText: string }>()

const point = (turn: number, radius: number): string =>
  `${Math.sin(turn * 2 * Math.PI) * radius} ${-Math.cos(turn * 2 * Math.PI) * radius}`

function sector(index: number): string {
  // 只有一项时差一点不画满，首尾重合的弧画不出来
  const half = Math.min(0.5 / props.items.length, 0.4999)
  const [from, to] = [index / props.items.length - half, index / props.items.length + half]
  const large = half > 0.25 ? 1 : 0
  return `M${point(from, RADIUS - 1)}A${RADIUS - 1} ${RADIUS - 1} 0 ${large} 1 ${point(to, RADIUS - 1)}`
    + `L${point(to, WHEEL_HOLE)}A${WHEEL_HOLE} ${WHEEL_HOLE} 0 ${large} 0 ${point(from, WHEEL_HOLE)}Z`
}

const place = (index: number) => {
  const [x, y] = point(index / props.items.length, (RADIUS + WHEEL_HOLE) / 2).split(' ')
  return { transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }
}
</script>

<style scoped>
.ocstate-wheel {
  position: absolute;
  z-index: 1;
  width: 208px;
  height: 208px;
  border-radius: 50%;
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.ocstate-wheel__ring {
  display: block;
  width: 100%;
  height: 100%;
  filter: drop-shadow(var(--oc-shadow-md));
}

.ocstate-wheel__sector {
  fill: var(--oc-bg-raised);
  stroke: var(--oc-border-default);
}

.ocstate-wheel__sector.is-active {
  fill: var(--oc-bg-accent);
}

.ocstate-wheel__item {
  position: absolute;
  top: 50%;
  left: 50%;
  display: flex;
}

.ocstate-wheel__item.is-active {
  --oc-icon-default: var(--oc-accent-fg);
}

.ocstate-wheel__title {
  position: absolute;
  top: 50%;
  left: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  width: 92px;
  height: 92px;
  padding: var(--oc-space-xs);
  border-radius: 50%;
  background: var(--oc-bg-raised);
  transform: translate(-50%, -50%);
}
</style>
