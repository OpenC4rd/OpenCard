<!-- 项目图标预览：把选中的图标画在可缩放平移的画布上。裁切出来的图标画整个文件，聚焦在它那一块上。 -->
<template>
  <div ref="viewportRef" class="project-icon-preview" :class="{ 'is-panning': isPanning }"
    role="group" tabindex="0" :aria-label="t('projectConfig.icons.previewLabel', { name: entry.name })"
    @pointerdown="pan.onPointerDown" @pointermove="pan.onPointerMove"
    @pointerup="pan.stopPanning" @pointercancel="pan.stopPanning"
    @dblclick="resetView" @wheel.prevent="handleWheel" @keydown="handleKeydown">
    <!-- 裁切出来的图标：整个文件都画出来，这一块加框、其余压暗，默认缩放到正好框住这一块。 -->
    <div v-if="sheetStyle" class="project-icon-preview__sheet" :style="sheetStyle" :aria-label="t('projectConfig.icons.cellInSheet')">
      <img class="project-icon-preview__sheet-image" :src="entry.src" alt="" :data-pixelated="entry.pixelated || undefined" />
      <span class="project-icon-preview__sheet-cell" :style="cellInSheet!" />
    </div>
    <ProjectIconView v-else class="project-icon-preview__icon" :entry="entry" mode="preview" :style="iconStyle" />
    <OcOverlayToolbar class="project-icon-preview__controls"
      :label="t('projectConfig.icons.previewControls')" :items="toolbarItems"
      @select="handleToolbarSelect" @change="handleToolbarSelect" @pointerdown.stop @dblclick.stop />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch, type CSSProperties } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ProjectIconCatalogEntry } from '../../features/workspace/services/projectIconCatalog'
import ProjectIconView from '../../features/workspace/components/ProjectIconView.vue'
import { iconSize } from '../../shared/model/iconGeometry'
import { readProjectIconSize } from '../../features/workspace/services/projectIconDimensionResolver'
import { handleViewportKey, wheelZoomFactor } from '../../shared/ui/viewport/viewportNavigation'
import { usePointerPan } from '../../shared/ui/viewport/usePointerPan'
import { useZoomPan } from '../../shared/ui/viewport/useZoomPan'
import OcOverlayToolbar from '../standard/OcOverlayToolbar.vue'
import { createViewportToolbarItems, handleViewportToolbar } from '../standard/overlayToolbarItems'

const MIN_SCALE = 0.1
const MAX_SCALE = 16
/** Room kept around the icon when it is fitted, the same margin the image preview keeps. */
const VIEWPORT_PADDING = 32
/** Box for an icon whose size is not known yet; replaced as soon as the file is measured. */
const UNMEASURED_BOX = 128

const props = defineProps<{ entry: ProjectIconCatalogEntry }>()
const { t } = useI18n()
const viewportRef = ref<HTMLElement | null>(null)
/** 视口中心，图标从这里起画。 */
const center = () => ({ x: (viewportRef.value?.clientWidth ?? 0) / 2, y: (viewportRef.value?.clientHeight ?? 0) / 2 })
const { panX, panY, scale, applyTransform, moveBy, zoomBy: zoomAround, stopZoomAnimation } = useZoomPan({
  minScale: MIN_SCALE, maxScale: MAX_SCALE, originAt: center,
})
const pan = usePointerPan(viewportRef, { panBy: moveBy, onStart: stopZoomAnimation })
const isPanning = pan.isPanning

/**
 * Screen pixels per icon pixel when the view was last fitted. It is measured once, when an icon is
 * opened or the user asks to fit again, and then left alone: resizing the panel does not move the view.
 */
const fitBase = ref<number | null>(null)

/**
 * Zoom works the way the image preview does: `scale` is relative to the fitted view, and the label is
 * the real ratio of screen pixels to the icon's own pixels. So 100% is the icon at its actual size, and
 * a 16-pixel cell fitted into the canvas reads as the large zoom it is. The icon's own size is its crop,
 * or its measured file.
 */
const naturalSize = computed(() => iconSize(props.entry, readProjectIconSize(props.entry)))
function measureFit(): number | null {
  const size = naturalSize.value
  const viewport = viewportRef.value
  if (!size || !viewport || viewport.clientWidth <= 0 || viewport.clientHeight <= 0) return null
  return Math.min(
    Math.max(1, viewport.clientWidth - VIEWPORT_PADDING * 2) / size.width,
    Math.max(1, viewport.clientHeight - VIEWPORT_PADDING * 2) / size.height,
  )
}
/** Where the cell sits in its sheet, as fractions of the sheet: the sheet's size is the file's own. */
const cellInSheet = computed<CSSProperties | null>(() => {
  const crop = props.entry.crop
  const sheet = crop ? readProjectIconSize(props.entry) : undefined
  if (!crop || !sheet) return null
  const percent = (value: number, whole: number) => `${(value / whole) * 100}%`
  return {
    left: percent(crop.x, sheet.width),
    top: percent(crop.y, sheet.height),
    width: percent(crop.w, sheet.width),
    height: percent(crop.h, sheet.height),
  }
})
const renderedScale = computed(() => fitBase.value === null ? null : fitBase.value * scale.value)

/**
 * The whole file, laid out so the crop's centre sits at the canvas centre at the current zoom. Zoom and
 * pan therefore behave exactly as for any other icon; they just reveal the rest of the file around it.
 */
const sheetStyle = computed<CSSProperties | null>(() => {
  const crop = props.entry.crop
  const sheet = crop ? readProjectIconSize(props.entry) : undefined
  const zoom = renderedScale.value
  if (!crop || !sheet || zoom === null) return null
  const focusX = (crop.x + crop.w / 2) * zoom
  const focusY = (crop.y + crop.h / 2) * zoom
  return {
    width: `${sheet.width * zoom}px`,
    height: `${sheet.height * zoom}px`,
    transform: `translate(${panX.value - focusX}px, ${panY.value - focusY}px)`,
  }
})

/**
 * The icon paints itself in `em` with its longer side as 1em, so zoom is a font size and pan is a
 * translation. No second rendering path: a context-tinted or pixelated icon looks as it does on a card.
 */
const iconStyle = computed<CSSProperties>(() => ({
  fontSize: renderedScale.value === null || !naturalSize.value
    ? `${UNMEASURED_BOX * scale.value}px`
    : `${Math.max(naturalSize.value.width, naturalSize.value.height) * renderedScale.value}px`,
  transform: `translate(${panX.value}px, ${panY.value}px)`,
}))

onMounted(resetView)
// A file's size arrives after it is opened: fit then, once, if nothing has been fitted yet.
watch(naturalSize, () => { if (fitBase.value === null) resetView() })
const toolbarItems = computed(() => createViewportToolbarItems(renderedScale.value, {
  zoomOut: t('cardDesigner.shortcuts.zoomOut'),
  scale: t('app.menu.zoomLevel'),
  fit: t('cardDesigner.shortcuts.fitViewport'),
  zoomIn: t('cardDesigner.shortcuts.zoomIn'),
}))

/**
 * A different icon is a different picture, so it is fitted afresh. The same icon after an edit (the
 * catalog hands over a new entry for every change) keeps the view the user left it at.
 */
watch(() => `${props.entry.seriesKey}\u0000${props.entry.iconKey}`, resetView)

function handleToolbarSelect(payload: { key: string, value?: string }): void {
  handleViewportToolbar(payload, renderedScale.value, { zoomBy, reset: resetView })
}

function zoomBy(factor: number): void {
  const { x, y } = center()
  zoomAround(factor, x, y)
}

/** Fits the icon in the canvas as it is now. Opening an icon, the fit button and double-click all land here. */
function resetView(): void {
  fitBase.value = measureFit()
  applyTransform({ x: 0, y: 0, scale: 1 })
}

function handleWheel(event: WheelEvent): void {
  const viewport = viewportRef.value
  if (!viewport) return
  const rect = viewport.getBoundingClientRect()
  zoomAround(wheelZoomFactor(event, viewport.clientHeight || window.innerHeight), event.clientX - rect.left, event.clientY - rect.top)
}

function handleKeydown(event: KeyboardEvent): void {
  handleViewportKey(event, { zoomBy, reset: resetView, panBy: moveBy })
}
</script>

<style scoped>
.project-icon-preview {
  position: relative;
  display: grid;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  place-items: center;
  outline: none;
  background-color: var(--oc-bg-raised);
  background-image: var(--oc-viewport-dot-pattern);
  background-size: var(--oc-viewport-dot-size);
  background-position: var(--oc-viewport-dot-position);
  cursor: grab;
  touch-action: none;
  user-select: none;
}

.project-icon-preview:focus-visible {
  box-shadow: inset var(--oc-focus-ring);
}

.project-icon-preview.is-panning {
  cursor: grabbing;
}

.project-icon-preview__icon {
  pointer-events: none;
}

/* 整个文件从画布中心起排，位置由 transform 把裁切那一块挪到中心。 */
.project-icon-preview__sheet {
  position: absolute;
  top: 50%;
  left: 50%;
  overflow: hidden;
  pointer-events: none;
}
.project-icon-preview__sheet-image { display: block; width: 100%; height: 100%; }
.project-icon-preview__sheet-image[data-pixelated] { image-rendering: pixelated; }
/* 框住这一块，并把文件的其余部分压暗。 */
.project-icon-preview__sheet-cell {
  position: absolute;
  outline: var(--oc-border-width) solid var(--oc-border-accent);
  box-shadow: 0 0 0 100vmax var(--oc-bg-modal-backdrop);
}

.project-icon-preview__controls {
  position: absolute;
  left: 50%;
  bottom: var(--oc-space-xs);
  transform: translateX(-50%);
}
</style>
