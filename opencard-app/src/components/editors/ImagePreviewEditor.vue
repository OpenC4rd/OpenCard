<!-- Image viewport: resolves an asset source and emits keyless viewport transform changes. -->
<template>
  <div
    ref="viewportRef"
    class="image-preview-editor"
    :class="{ 'is-panning': isPanning }"
    tabindex="0"
    :aria-label="t('imagePreview.viewport', { name: fileName })"
    @pointerdown="pan.onPointerDown"
    @pointermove="pan.onPointerMove"
    @pointerup="pan.stopPanning"
    @pointercancel="pan.stopPanning"
    @dblclick="resetView"
    @wheel.prevent="handleWheel"
    @keydown="handleKeydown"
  >
    <div v-if="isDiff" class="image-preview-editor__diff-viewports">
      <article v-for="side in diffSides" :key="side.key" class="image-preview-editor__diff-panel">
        <header class="image-preview-editor__diff-label">{{ side.label }}</header>
        <img
          v-if="side.src"
          class="image-preview-editor__image"
          :class="{ 'is-pixelated': pixelated }"
          :src="side.src"
          :alt="`${fileName} (${side.label})`"
          :style="resolveImageStyle(side.key)"
          :data-image-side="side.key"
          draggable="false"
          @load="handleLoad"
          @error="handleError"
        />
      </article>
    </div>
    <img
      v-else-if="imageSrc && !loadError"
      class="image-preview-editor__image"
      :class="{ 'is-pixelated': pixelated }"
      :src="imageSrc"
      :alt="fileName"
      :style="resolveImageStyle('single')"
      data-image-side="single"
      draggable="false"
      @load="handleLoad"
      @error="handleError"
    />

    <div v-if="loadError" class="image-preview-editor__empty">
      <OcText tone="muted" size="xl">{{ t('imagePreview.unavailable') }}</OcText>
      <OcText tone="muted">{{ fileName }}</OcText>
    </div>

    <OcOverlayToolbar
      v-if="isImageReady"
      class="image-preview-editor__controls"
      :label="t('imagePreview.controls')"
      :items="toolbarItems"
      @select="handleToolbarSelect"
      @change="handleToolbarSelect"
      @pointerdown.stop
      @dblclick.stop
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch, type CSSProperties } from 'vue'
import { useI18n } from 'vue-i18n'
import { convertFileSrc } from '@tauri-apps/api/core'
import type { EditorProps } from '../../features/editor-runtime/editorProtocol'
import type { EditorPresentation } from '../../shared/ui/editorPresentation.types'
import {
  fitContentScale,
  handleViewportKey,
} from '../../shared/ui/viewport/viewportNavigation'
import { useFittedViewport } from '../../shared/ui/viewport/useFittedViewport'
import { usePointerPan } from '../../shared/ui/viewport/usePointerPan'
import type { ViewportTransform } from '../../shared/ui/viewport/useZoomPan'
import { useProjectStore } from '../../features/workspace/store/projectStore'
import OcText from '../base/OcText.vue'
import OcOverlayToolbar from '../standard/OcOverlayToolbar.vue'
import { createViewportToolbarItems, handleViewportToolbar } from '../standard/overlayToolbarItems'

type ImageSideKey = 'single' | 'before' | 'after'
type ImageState = { width: number; height: number; failed: boolean }

const MIN_SCALE = 0.1
const MAX_SCALE = 16
const TRANSFORM_EPSILON = 0.01
const VIEWPORT_PADDING = 32

const props = defineProps<EditorProps>()
const editorState = computed(() => props.session.state)
const filePath = computed(() => editorState.value.path ?? `draft://${editorState.value.id}`)
type ImageViewState = { viewportTransform?: ViewportTransform; pixelated?: boolean }
const viewState = computed(() => (editorState.value.viewState['image-preview'] as ImageViewState | undefined) ?? {})
const { t } = useI18n()
const { resolveAssetSrc } = useProjectStore()

const viewportRef = ref<HTMLElement | null>(null)
const viewportWidth = ref(0)
const viewportHeight = ref(0)
const imageStates = reactive<Record<ImageSideKey, ImageState>>({
  single: { width: 0, height: 0, failed: false },
  before: { width: 0, height: 0, failed: false },
  after: { width: 0, height: 0, failed: false },
})

let resizeObserver: ResizeObserver | null = null

const imageSrc = computed(() => editorState.value.resourceKind === 'workspace'
  ? resolveAssetSrc(filePath.value)
  : convertFileSrc(filePath.value))
const isDiff = computed(() => editorState.value.mode === 'diff' && Boolean(props.comparison))
function snapshotRelativePath(): string {
  const normalizedPath = filePath.value.replace(/\\/g, '/')
  const normalizedProjectRoot = props.resourceRootPath?.replace(/\\/g, '/').replace(/\/+$/, '')
  if (normalizedProjectRoot
    && normalizedPath.toLocaleLowerCase().startsWith(`${normalizedProjectRoot.toLocaleLowerCase()}/`)) {
    return normalizedPath.slice(normalizedProjectRoot.length + 1)
  }
  return normalizedPath.replace(/^[/\\]+/, '')
}

function snapshotAssetSrc(root: string | null | undefined): string {
  if (!root) return ''
  return convertFileSrc(`${root.replace(/[\\/]+$/, '')}/${snapshotRelativePath()}`)
}

const beforeImageSrc = computed(() => snapshotAssetSrc(props.comparison?.before.resourceRootPath))
const afterImageSrc = computed(() => snapshotAssetSrc(props.comparison?.after.resourceRootPath))
const diffSides = computed(() => ([
  {
    key: 'before' as const,
    label: props.comparison?.before.label ?? 'Before',
    src: beforeImageSrc.value,
  },
  {
    key: 'after' as const,
    label: props.comparison?.after.label ?? 'After',
    src: afterImageSrc.value,
  },
]))
const fileName = computed(() => filePath.value.split(/[/\\]/).pop() || filePath.value)
const loadError = computed(() => !imageSrc.value || imageStates.single.failed)
const primaryImageState = computed(() => {
  if (!isDiff.value) return imageStates.single
  if (imageStates.after.width > 0 && imageStates.after.height > 0) return imageStates.after
  return imageStates.before
})
const isImageReady = computed(() => {
  if (!isDiff.value) return imageStates.single.width > 0 && imageStates.single.height > 0 && !loadError.value
  return [imageStates.before, imageStates.after].some(state => state.width > 0 && state.height > 0 && !state.failed)
})
const contentViewportWidth = computed(() => isDiff.value ? viewportWidth.value / 2 : viewportWidth.value)

const view = useFittedViewport({
  viewportWidth: () => contentViewportWidth.value,
  viewportHeight: () => viewportHeight.value,
  contentWidth: () => primaryImageState.value.width,
  contentHeight: () => primaryImageState.value.height,
  padding: VIEWPORT_PADDING,
  minScale: MIN_SCALE,
  maxScale: MAX_SCALE,
})
const { panX, panY, scale, renderedScale, resetView, moveBy, zoomBy, stopZoomAnimation } = view
let lastEmittedTransform: ViewportTransform | null = viewState.value.viewportTransform
  ? view.applyTransform(viewState.value.viewportTransform)
  : null
const pan = usePointerPan(viewportRef, { panBy: moveBy, canStart: () => isImageReady.value, onStart: stopZoomAnimation })
const isPanning = pan.isPanning

function resolveImageStyle(side: ImageSideKey): CSSProperties {
  const state = imageStates[side]
  const sideFitScale = fitContentScale(state.width, state.height, contentViewportWidth.value, viewportHeight.value, VIEWPORT_PADDING)
  const sideRenderedScale = sideFitScale * scale.value
  const offsetX = (contentViewportWidth.value - state.width * sideRenderedScale) / 2
  const offsetY = (viewportHeight.value - state.height * sideRenderedScale) / 2
  return {
    width: `${state.width}px`,
    height: `${state.height}px`,
    transform: `translate(${offsetX + panX.value}px, ${offsetY + panY.value}px) scale(${sideRenderedScale})`,
  }
}
const pixelated = computed(() => viewState.value.pixelated ?? false)
const pixelatedLabel = computed(() => t('projectConfig.icons.pixelated'))
const toolbarItems = computed(() => [
  ...createViewportToolbarItems(renderedScale.value, {
    zoomOut: t('cardDesigner.shortcuts.zoomOut'),
    scale: t('app.menu.zoomLevel'),
    fit: t('cardDesigner.shortcuts.fitViewport'),
    zoomIn: t('cardDesigner.shortcuts.zoomIn'),
  }),
  { type: 'divider' as const, key: 'image-options' },
  {
    key: 'toggle-pixelated',
    icon: 'mdiCubeUnfolded' as const,
    title: pixelatedLabel.value,
    active: pixelated.value,
    variant: pixelated.value ? 'soft' as const : 'ghost' as const,
  },
])

function handleToolbarSelect(payload: { key: string, value?: string }): void {
  if (handleViewportToolbar(payload, renderedScale.value, { zoomBy, reset: resetView })) return
  if (payload.key === 'toggle-pixelated') props.session.updateViewState('image-preview', { pixelated: !pixelated.value })
}

function applyViewportTransform(value: ViewportTransform = { x: 0, y: 0, scale: 1 }): void {
  lastEmittedTransform = view.applyTransform(value)
}

function resolveImageSide(image: HTMLImageElement): ImageSideKey {
  const side = image.dataset.imageSide
  return side === 'before' || side === 'after' ? side : 'single'
}

function handleLoad(event: Event): void {
  const image = event.currentTarget
  if (!(image instanceof HTMLImageElement)) return
  const state = imageStates[resolveImageSide(image)]
  state.width = image.naturalWidth
  state.height = image.naturalHeight
  state.failed = false
}

function handleError(event: Event): void {
  const image = event.currentTarget
  if (!(image instanceof HTMLImageElement)) return
  const state = imageStates[resolveImageSide(image)]
  state.width = 0
  state.height = 0
  state.failed = true
}

function handleWheel(event: WheelEvent): void {
  if (!isImageReady.value) return
  const viewport = viewportRef.value
  if (!viewport) return
  const rect = viewport.getBoundingClientRect()
  const pointerX = event.clientX - rect.left
  const viewportX = isDiff.value && contentViewportWidth.value > 0
    ? pointerX % contentViewportWidth.value
    : pointerX
  view.zoomByWheel(event, viewportX, event.clientY - rect.top)
}

function handleKeydown(event: KeyboardEvent): void {
  if (!isImageReady.value) return
  handleViewportKey(event, { zoomBy, reset: resetView, panBy: moveBy })
}

function hasSameTransform(left: ViewportTransform | null, right: ViewportTransform): boolean {
  return Boolean(left)
    && Math.abs(left!.x - right.x) < TRANSFORM_EPSILON
    && Math.abs(left!.y - right.y) < TRANSFORM_EPSILON
    && Math.abs(left!.scale - right.scale) < TRANSFORM_EPSILON
}

watch([imageSrc, beforeImageSrc, afterImageSrc], () => {
  for (const state of Object.values(imageStates)) {
    state.width = 0
    state.height = 0
    state.failed = false
  }
  applyViewportTransform(viewState.value.viewportTransform)
})

watch(
  () => viewState.value.viewportTransform,
  (value) => {
    if (!value || hasSameTransform(value, { x: panX.value, y: panY.value, scale: scale.value })) return
    applyViewportTransform(value)
  },
  { deep: true },
)

watch(
  () => [panX.value, panY.value, scale.value] as const,
  ([x, y, zoomScale]) => {
    const next = { x, y, scale: zoomScale }
    if (hasSameTransform(lastEmittedTransform, next)) return
    lastEmittedTransform = next
    props.session.updateViewState('image-preview', { viewportTransform: next })
  },
)

onMounted(() => {
  const viewport = viewportRef.value
  if (viewport) {
    resizeObserver = new ResizeObserver(([entry]) => {
      if (!entry) return
      viewportWidth.value = entry.contentRect.width
      viewportHeight.value = entry.contentRect.height
    })
    viewportWidth.value = viewport.clientWidth
    viewportHeight.value = viewport.clientHeight
    resizeObserver.observe(viewport)
  }

})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
})

const presentation = computed<EditorPresentation>(() => ({
  title: fileName.value,
  description: '',
  icon: 'mdiFileImageOutline',
}))

defineExpose({ resetView, presentation })
</script>

<style scoped>
.image-preview-editor {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  outline: none;
  background-color: var(--oc-bg-raised);
  background-image: var(--oc-viewport-dot-pattern);
  background-size: var(--oc-viewport-dot-size);
  background-position: var(--oc-viewport-dot-position);
  cursor: grab;
  user-select: none;
  touch-action: none;
}

.image-preview-editor:focus-visible {
  box-shadow: inset var(--oc-focus-ring);
}

.image-preview-editor.is-panning {
  cursor: grabbing;
}

.image-preview-editor__image {
  position: absolute;
  top: 0;
  left: 0;
  display: block;
  max-width: none;
  max-height: none;
  transform-origin: 0 0;
  pointer-events: none;
  box-shadow: var(--oc-shadow-md);
}

.image-preview-editor__image.is-pixelated {
  image-rendering: pixelated;
}

.image-preview-editor__diff-viewports {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  width: 100%;
  height: 100%;
}

.image-preview-editor__diff-panel {
  position: relative;
  min-width: 0;
  min-height: 0;
  margin: 0;
  overflow: hidden;
}

.image-preview-editor__diff-panel + .image-preview-editor__diff-panel {
  border-left: var(--oc-border-width) solid var(--oc-border-muted);
}

.image-preview-editor__diff-label {
  position: absolute;
  z-index: 1;
  top: 0;
  right: 0;
  left: 0;
  padding: var(--oc-space-xs) var(--oc-space-sm);
  border-bottom: var(--oc-border-width) solid var(--oc-border-muted);
  background: var(--oc-bg-raised);
  color: var(--oc-fg-muted);
  font-size: var(--oc-text-sm);
}

.image-preview-editor__empty {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--oc-space-xs);
}

.image-preview-editor__controls {
  position: absolute;
  left: 50%;
  bottom: var(--oc-space-xs);
  transform: translateX(-50%);
}
</style>
