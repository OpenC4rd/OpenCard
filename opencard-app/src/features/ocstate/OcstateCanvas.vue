<!-- 牌桌的画布，编辑和试玩共用：按毫米绘制整张桌子；拖动、选中、右键菜单和快捷键都在这里换算成改动。 -->
<template>
  <div
    ref="viewportRef"
    class="ocstate-canvas"
    :class="{ 'is-panning': isPanning, 'is-dragging': drag }"
    tabindex="0"
    :aria-label="label"
    @pointerdown="handlePointerDown"
    @pointermove="pan.onPointerMove"
    @pointerup="handlePointerUp"
    @pointercancel="pan.stopPanning"
    @dblclick="handleDoubleClick"
    @contextmenu="openMenu"
    @wheel.prevent="handleWheel"
    @keydown="handleKeydown"
  >
    <template v-if="state.ready.value">
      <div v-if="table" ref="worldRef" class="ocstate-canvas__world" :style="worldStyle">
        <OcstateNodeView :node="shown!.root" />
        <OcstateOverlay :table="shown!" :selected="selected" :drag="drag" :hands="hands ?? []" />
      </div>
      <div v-else class="ocstate-canvas__empty">
        <OcText tone="muted" size="xl">{{ emptyText }}</OcText>
      </div>
    </template>
    <OcOverlayToolbar
      v-if="table"
      class="ocstate-canvas__controls"
      :label="t('ocstateEditor.controls')"
      :items="toolbarItems"
      @select="handleToolbarSelect"
      @change="handleToolbarSelect"
      @pointerdown.stop
      @dblclick.stop
      @contextmenu.stop
    />
    <OcContextMenu :menu="menu" />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { OcNodeKey } from '../../shared/ui/node/node.types'
import { isMacPlatform } from '../../shared/model/platform'
import { useContextMenu } from '../../shared/ui/useContextMenu'
import { SCREEN_PIXELS_PER_MM, handleViewportKey } from '../../shared/ui/viewport/viewportNavigation'
import { useFittedViewport } from '../../shared/ui/viewport/useFittedViewport'
import { POINTER_FOCUS, usePointerPan } from '../../shared/ui/viewport/usePointerPan'
import OcText from '../../components/base/OcText.vue'
import OcContextMenu from '../../components/standard/OcContextMenu.vue'
import OcOverlayToolbar from '../../components/standard/OcOverlayToolbar.vue'
import { createViewportToolbarItems, handleViewportToolbar } from '../../components/standard/overlayToolbarItems'
import OcstateNodeView from './OcstateNodeView.vue'
import OcstateOverlay from './OcstateOverlay.vue'
import type { OcstateBoard } from './ocstateBoard'
import { arrowDelta, commandForKey, nudgeOps, type OcstateCommand } from './ocstateCommands'
import type { DropPlan } from './ocstateDrop'
import { entityAt, pileOf } from './ocstateGeometry'
import type { ObjectFile } from './useObjectFiles'
import type { SourceCommand } from './useObjectSources'
import type { useOcstateActions } from './useOcstateActions'
import { useBoardMotion } from './useBoardMotion'
import { useOcstateDrag } from './useOcstateDrag'

const VIEWPORT_PADDING = 32
const MIN_SCALE = 0.05
const MAX_SCALE = 40
/** 按下到松开移动不超过这么多像素算点击，否则算拖动画布。 */
const CLICK_SLOP = 4

const props = defineProps<{
  state: OcstateBoard
  actions: ReturnType<typeof useOcstateActions>
  /** 从树里拖过来的节点要放下哪些物体，一个算一份；不是物体时返回空；不给就不能增加东西。 */
  piecesOf?: (keys: readonly OcNodeKey[]) => ObjectFile[]
  label: string
  emptyText: string
}>()
const { t } = useI18n()
const { document: board, table, hands } = props.state
const { selected, edit, run } = props.actions

const viewportRef = ref<HTMLElement | null>(null)
const worldRef = ref<HTMLElement | null>(null)
const viewportWidth = ref(0)
const viewportHeight = ref(0)
const view = useFittedViewport({
  viewportWidth: () => viewportWidth.value,
  viewportHeight: () => viewportHeight.value,
  contentWidth: () => table.value?.root.w ?? 0,
  contentHeight: () => table.value?.root.h ?? 0,
  padding: VIEWPORT_PADDING,
  minScale: MIN_SCALE,
  maxScale: MAX_SCALE,
})
const { contentTransform, renderedScale, resetView, moveBy, zoomBy, stopZoomAnimation } = view
const pan = usePointerPan(viewportRef, { panBy: moveBy, canStart: () => Boolean(table.value), onStart: stopZoomAnimation })
const isPanning = pan.isPanning
/** `--ocstate-zoom` 让数字角标和选中框在屏幕上保持固定大小。 */
const worldStyle = computed(() => ({ transform: contentTransform.value, '--ocstate-zoom': String(renderedScale.value) }))

/** 视口坐标 → 桌面坐标（毫米）；世界元素自己没有尺寸，它的位置就是桌面原点。 */
function toTable(x: number, y: number): { x: number; y: number } {
  const origin = worldRef.value?.getBoundingClientRect()
  return { x: (x - (origin?.left ?? 0)) / renderedScale.value, y: (y - (origin?.top ?? 0)) / renderedScale.value }
}
const hitAt = (event: MouseEvent): string | null => table.value && entityAt(table.value, toTable(event.clientX, event.clientY))

// ---- 拖放 ----
function describeDrop(plan: DropPlan | null): string {
  if (!plan) return t(table.value?.slots.size ? 'ocstateEditor.drop.outside' : 'ocstateEditor.drop.noSlot')
  const { slot } = plan.target
  if (plan.pile) return t('ocstateEditor.drop.onPile', { count: plan.pile + plan.places.length })
  if (plan.at) return t('ocstateEditor.drop.at', plan.at)
  return t(slot.arrange === 'row' ? 'ocstateEditor.drop.inRow' : 'ocstateEditor.drop.onTop', { slot: slot.name })
}

const { drag, press } = useOcstateDrag({
  viewport: viewportRef,
  state: props.state,
  toTable,
  zoom: () => renderedScale.value,
  piecesOf: props.piecesOf,
  describe: describeDrop,
  unusable: object => t('ocstateEditor.drop.unusable', { name: object.name }),
  onDrop(change, ids) {
    const isNew = change.ops.some(op => op.type === 'create')
    edit({ label: t(isNew ? 'ocstateEditor.commands.create' : 'ocstateEditor.commands.move'), ...change })
    selected.value = ids
    viewportRef.value?.focus(POINTER_FOCUS)
  },
  onLetGo: from => motion.letGo(from),
})
/** 画出来的桌子：拖着东西时，拿走的已经不在原处了。 */
const shown = computed(() => drag.value?.board ?? table.value)
const motion = useBoardMotion(worldRef, shown, board)
// 别人放下的，从他手里的位置落回桌上
if (hands) {
  watch(hands, (now, before) => {
    const held = new Set(now.flatMap(hand => hand.items.map(({ id }) => id)))
    motion.letGo(new Map(before.flatMap(({ items, x, y }) => items.filter(({ id }) => !held.has(id))
      .map(({ id, dx, dy, angle }) => [id, { x: dx + x, y: dy + y, angle }]))))
  })
}
if (props.state.outcome) {
  watch(props.state.outcome, (outcome) => {
    if (outcome) motion.play(outcome.kind, outcome.ops.flatMap(op => ('id' in op ? op.id : [])))
  }, { flush: 'post' })
}

let pending: { x: number; y: number; click: () => void } | null = null
/** 按在实物上是拖它，按在桌面或空白处是平移；没怎么移动就松手算点击。 */
function handlePointerDown(event: PointerEvent): void {
  if (!table.value || event.button > 1) return
  const pressed = event.button === 0 ? hitAt(event) : null
  const isAdditive = event.shiftKey || (isMacPlatform() ? event.metaKey : event.ctrlKey)
  const click = () => {
    if (!isAdditive) selected.value = pressed ? [pressed] : []
    else if (pressed) {
      const others = selected.value.filter(id => id !== pressed)
      selected.value = others.length < selected.value.length ? others : [...others, pressed]
    }
  }
  if (!pressed || pressed === table.value.root.id || isAdditive) {
    pending = event.button === 0 ? { x: event.clientX, y: event.clientY, click } : null
    pan.onPointerDown(event)
    return
  }
  event.preventDefault()
  viewportRef.value?.focus(POINTER_FOCUS)
  press(event, pressed, props.actions.targets(pressed), click)
}

function handlePointerUp(event: PointerEvent): void {
  pan.stopPanning(event)
  if (pending && Math.hypot(event.clientX - pending.x, event.clientY - pending.y) <= CLICK_SLOP) pending.click()
  pending = null
}

/** 双击实物选中整摞，双击桌面复位视图。 */
function handleDoubleClick(event: MouseEvent): void {
  const hit = hitAt(event)
  if (table.value && hit && hit !== table.value.root.id) selected.value = pileOf(table.value, hit)
  else resetView()
}

const menu = useContextMenu()
function openMenu(event: MouseEvent | KeyboardEvent): void {
  if (event instanceof MouseEvent) {
    const hit = hitAt(event)
    if (!hit) return
    selected.value = props.actions.targets(hit)
  }
  menu.trigger(event, () => props.actions.menu(selected.value), key => run(key as OcstateCommand | SourceCommand))
}

function handleKeydown(event: KeyboardEvent): void {
  // 工具条里的文本框也在画布内
  if (event.target instanceof HTMLInputElement || !board.value || !table.value) return
  openMenu(event)
  if (event.defaultPrevented) return
  const command = commandForKey(event)
  const step = arrowDelta(event)
  const nudge = step ? nudgeOps(board.value, table.value, selected.value, step) : []
  if (event.key === 'Escape' && selected.value.length) selected.value = []
  else if (command && selected.value.length) run(command)
  else if (nudge.length) {
    edit({ label: t('ocstateEditor.commands.move'), ops: nudge, merge: { family: 'ocstate.nudge', target: selected.value.join() } })
  } else {
    handleViewportKey(event, { zoomBy, reset: resetView, panBy: moveBy })
    return
  }
  event.preventDefault()
}

// ---- 缩放 ----
/** 100% 是实物大小：1 毫米画成屏幕上的 1 毫米。 */
const physicalScale = computed(() => renderedScale.value / SCREEN_PIXELS_PER_MM)
const toolbarItems = computed(() => createViewportToolbarItems(physicalScale.value, {
  zoomOut: t('cardDesigner.shortcuts.zoomOut'),
  scale: t('app.menu.zoomLevel'),
  fit: t('cardDesigner.shortcuts.fitViewport'),
  zoomIn: t('cardDesigner.shortcuts.zoomIn'),
}))

function handleToolbarSelect(payload: { key: string, value?: string }): void {
  handleViewportToolbar(payload, physicalScale.value, { zoomBy, reset: resetView })
}

function handleWheel(event: WheelEvent): void {
  const viewport = viewportRef.value
  if (!viewport || !table.value) return
  const rect = viewport.getBoundingClientRect()
  view.zoomByWheel(event, event.clientX - rect.left, event.clientY - rect.top)
}

let resizeObserver: ResizeObserver | null = null
onMounted(() => {
  const viewport = viewportRef.value
  if (!viewport) return
  viewportWidth.value = viewport.clientWidth
  viewportHeight.value = viewport.clientHeight
  resizeObserver = new ResizeObserver(([entry]) => {
    if (!entry) return
    viewportWidth.value = entry.contentRect.width
    viewportHeight.value = entry.contentRect.height
  })
  resizeObserver.observe(viewport)
})
onBeforeUnmount(() => resizeObserver?.disconnect())

defineExpose({ resetView })
</script>

<style scoped>
.ocstate-canvas {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  outline: none;
  cursor: grab;
  user-select: none;
  touch-action: none;
}

.ocstate-canvas:focus-visible {
  box-shadow: inset var(--oc-focus-ring);
}

.ocstate-canvas.is-panning,
.ocstate-canvas.is-dragging {
  cursor: grabbing;
}

.ocstate-canvas__world {
  position: absolute;
  top: 0;
  left: 0;
  transform-origin: 0 0;
}

.ocstate-canvas__empty {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--oc-space-lg);
  text-align: center;
}

.ocstate-canvas__controls {
  position: absolute;
  left: 50%;
  bottom: var(--oc-space-xs);
  transform: translateX(-50%);
}
</style>
