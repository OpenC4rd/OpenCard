<!-- 业务 概览里的一张牌：和编辑器画布用同一个卡面组件，字体和图片到了会自己重画。 -->
<template>
  <span class="workbench-start-card" :style="{ '--ratio': ratio, '--root': Math.sqrt(ratio) }">
    <CardFaceRenderer v-if="render" :face="render.face" :resource-context="render.resources" :render-scale="render.scale" />
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import CardFaceRenderer from '../../card-rendering/components/CardFaceRenderer.vue'
import { prepareCardRender } from '../../card-rendering/renderPipeline'
import { useProjectStore } from '../../workspace/store/projectStore'
import type { StartCard } from '../composables/useWorkbenchStart'

defineOptions({ name: 'WorkbenchStartCard' })
const props = defineProps<{ card: StartCard }>()
/** 画布长边的像素，按这里显示的最大尺寸，再大也看不出区别。 */
const PIXELS = 900

const { renderEnvironment } = useProjectStore()
const render = computed(() => {
  const { source: { document, resourceRootPath, sourceFilePath }, instance } = props.card
  try {
    // 只看成品，不要出血
    const { document: { faces: { front } }, resources } = prepareCardRender({
      document: { ...document, bleed: '0' }, instance, resourceRootPath, sourceFilePath, environment: renderEnvironment.value,
    })
    return { face: front, resources, scale: PIXELS / Math.max(front.width, front.height, 1) }
  } catch { return null }
})
const ratio = computed(() => (render.value && render.value.face.width / render.value.face.height) || 63 / 88)
</script>

<style scoped>
/* 横的竖的面积一样大；`--card-size` 由外面给。 */
.workbench-start-card {
  display: block;
  width: calc(var(--card-size) * var(--root));
  aspect-ratio: var(--ratio);
}

/* 画布自己按卡牌的真实尺寸写了宽高，这里要按格子缩放 */
.workbench-start-card :deep(canvas) {
  width: 100% !important;
  height: 100% !important;
  filter: drop-shadow(0 0.25rem 0.75rem rgb(0 0 0 / 28%));
}
</style>
