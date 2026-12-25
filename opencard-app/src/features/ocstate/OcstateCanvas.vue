<!-- 牌桌的画布，编辑和试玩共用：按毫米绘制整张桌子；拖动、框选、操作轮盘、右键菜单和快捷键都在这里换算成改动。 -->
<template>
  <div
    ref="viewportRef"
    class="ocstate-canvas"
    :class="{ 'can-pan': panKey, 'is-panning': isPanning, 'is-dragging': drag, 'is-layered': isLayered }"
    tabindex="0"
    :aria-label="label"
    @pointerdown="handlePointerDown"
    @pointermove="handlePointerMove"
    @pointerup="handlePointerUp"
    @pointercancel="handlePointerCancel"
    @dblclick="handleDoubleClick"
    @contextmenu.prevent
    @wheel.prevent="handleWheel"
    @keydown="handleKeydown"
    @keyup.space="panKey = false"
    @blur="panKey = false"
  >
    <template v-if="state.ready.value">
      <div v-if="table" ref="worldRef" class="ocstate-canvas__world" :style="worldStyle">
        <div v-for="{ placed, label: name, mine } in areas ?? []" :key="placed.slot.name" class="ocstate-canvas__area"
          :class="{ 'is-mine': mine }"
          :style="{ width: `${placed.slot.w}px`, height: `${placed.slot.h}px`, transform: cssMatrix(placed.matrix) }">
          <span class="ocstate-canvas__area-name">{{ name }}</span>
        </div>
        <OcstateNodeView :node="shown!.root" />
        <OcstateOverlay :table="shown!" :selected="marked" :drag="drag" :hands="hands ?? []" />
      </div>
      <div v-else class="ocstate-canvas__empty">
        <OcText tone="muted" size="xl">{{ emptyText }}</OcText>
      </div>
    </template>
    <div v-if="marquee" class="ocstate-canvas__marquee" :style="marqueeStyle" />
    <OcstateWheel v-if="wheelView" v-bind="wheelView" :idle-text="t('ocstateEditor.wheelCancel')" />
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
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { OcActionDefinition } from '../../shared/ui/action/action.types'
import type { OcNodeKey } from '../../shared/ui/node/node.types'
import { clamp } from '../../shared/model/number'
import { isMacPlatform } from '../../shared/model/platform'
import { trackPointerDrag } from '../../shared/ui/pointerDrag'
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
import OcstateWheel from './OcstateWheel.vue'
import type { OcstateBoard } from './ocstateBoard'
import { arrowDelta, commandForKey, nudgeOps, type OcstateCommand } from './ocstateCommands'
import type { DropPlan } from './ocstateDrop'
import { cssMatrix, entitiesWithin, entityAt, pileOf } from './ocstateGeometry'
import type { ObjectFile } from './useObjectFiles'
import type { SourceCommand } from './useObjectSources'
import type { useOcstateActions } from './useOcstateActions'
import { useBoardMotion } from './useBoardMotion'
import { useOcstateDrag } from './useOcstateDrag'
import { WHEEL_RADIUS, useOcstateWheel } from './useOcstateWheel'

const VIEWPORT_PADDING = 32
const MIN_SCALE = 0.05
const MAX_SCALE = 40
/** 按下以后移动超过这么多像素才算框选，否则算点击。 */
const CLICK_SLOP = 4
/** 牌面最多按多细（像素 / 毫米）存成单独的层；放得更大时画面里没几张牌，直接画原图。 */
const MAX_DETAIL = 4
/** 缩放停下这么久再换牌面的精细程度，缩放途中不重画。 */
const DETAIL_DELAY_MS = 150

const props = defineProps<{
  state: OcstateBoard
  actions: ReturnType<typeof useOcstateActions>
  /** 从树里拖过来的节点要放下哪些物体，一个算一份；不是物体时返回空；不给就不能增加东西。 */
  piecesOf?: (keys: readonly OcNodeKey[]) => ObjectFile[]
  label: string
  emptyText: string
}>()
const { t } = useI18n()
const { document: board, table, hands, areas } = props.state
const { selected, edit, run } = props.actions

const viewportRef = ref<HTMLElement | null>(null)
const worldRef = ref<HTMLElement | null>(null)
const viewportWidth = ref(0)
const viewportHeight = ref(0)
/** 适应视图时要露出来的范围：整张桌子，加上桌子外面的玩家区域。 */
const wholeBounds = computed(() => {
  const root = table.value?.root
  const outside = areas?.value.map(({ placed: { slot } }) => slot) ?? []
  const left = Math.min(0, ...outside.map(({ x }) => x))
  return {
    root: `${root?.w} ${root?.h}`,
    left,
    w: Math.max(root?.w ?? 0, ...outside.map(({ x, w }) => x + w)) - left,
    h: Math.max(root?.h ?? 0, ...outside.map(({ y, h }) => y + h)),
  }
})
const bounds = shallowRef(wholeBounds.value)
const view = useFittedViewport({
  viewportWidth: () => viewportWidth.value,
  viewportHeight: () => viewportHeight.value,
  contentWidth: () => bounds.value.w,
  contentHeight: () => bounds.value.h,
  padding: VIEWPORT_PADDING,
  minScale: MIN_SCALE,
  maxScale: MAX_SCALE,
})
const { contentTransform, renderedScale, moveBy, zoomBy, stopZoomAnimation } = view
function resetView(): void {
  bounds.value = wholeBounds.value
  view.resetView()
}
// 有人加入会多出一块区域；自己挪过视图的不去动它
watch(wholeBounds, (next) => {
  const isFitted = view.scale.value === 1 && !view.panX.value && !view.panY.value
  if (isFitted || next.root !== bounds.value.root) bounds.value = next
}, { flush: 'sync' })
const pan = usePointerPan(viewportRef, { panBy: moveBy, canStart: () => Boolean(table.value), onStart: stopZoomAnimation })
const isPanning = pan.isPanning
/** `--ocstate-zoom` 让数字角标和选中框在屏幕上保持固定大小。 */
const worldStyle = computed(() => ({
  transform: `${contentTransform.value} translateX(${-bounds.value.left}px)`,
  '--ocstate-zoom': String(renderedScale.value),
  '--ocstate-detail': String(detail.value),
}))
/** 层只比屏幕上精细不到一倍：缩小很多倍再显示会有锯齿，放大了会发糊。 */
const detailFor = (scale: number): number => 2 ** Math.ceil(Math.log2(scale))
const detail = ref(1)
const isLayered = computed(() => detail.value <= MAX_DETAIL)
let detailTimer: ReturnType<typeof setTimeout> | undefined
watch(renderedScale, (scale) => {
  clearTimeout(detailTimer)
  detailTimer = setTimeout(() => { detail.value = detailFor(scale) }, DETAIL_DELAY_MS)
}, { immediate: true })
onBeforeUnmount(() => clearTimeout(detailTimer))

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
  const area = areas?.value.find(({ placed }) => placed.slot.name === slot.name)
  if (area && !area.mine) return t('ocstateEditor.drop.inArea', { area: area.label })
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

// ---- 指针 ----
const isAdditive = (event: PointerEvent): boolean => event.shiftKey || (isMacPlatform() ? event.metaKey : event.ctrlKey)
/** 按着空格时左键也是平移：触控板没有中键。 */
const panKey = ref(false)

/** 左键按在实物上是拖它，按在桌面或空白处是框选；中键平移；右键（Mac 上也可以按着 Control）是操作轮盘。 */
function handlePointerDown(event: PointerEvent): void {
  if (!table.value || marquee.value || wheel.shown.value) return
  const isRight = event.button === 2 || (event.button === 0 && event.ctrlKey && isMacPlatform())
  if (event.button === 1 || (event.button === 0 && panKey.value)) return pan.onPointerDown(event)
  if (event.button !== 0 && !isRight) return
  event.preventDefault()
  viewportRef.value?.focus(POINTER_FOCUS)
  const pressed = hitAt(event)
  if (isRight) {
    viewportRef.value?.setPointerCapture(event.pointerId)
    if (pressed) selected.value = props.actions.targets(pressed)
    return wheel.start(event, pressed ? wheelItems() : [])
  }
  const others = isAdditive(event) ? selected.value.filter(id => id !== pressed) : []
  const click = () => {
    if (pressed) selected.value = isAdditive(event) && others.length < selected.value.length ? others : [...others, pressed]
    else if (!isAdditive(event)) selected.value = []
  }
  if (pressed && pressed !== table.value.root.id) {
    press(event, pressed, isAdditive(event) ? [...others, pressed] : props.actions.targets(pressed), click)
  } else frameSelect(event, click)
}

function handlePointerMove(event: PointerEvent): void {
  pan.onPointerMove(event)
  wheel.move(event)
}
function handlePointerUp(event: PointerEvent): void {
  pan.stopPanning(event)
  if (wheel.release()) openMenu(event)
}
function handlePointerCancel(event: PointerEvent): void {
  pan.stopPanning(event)
  wheel.close()
}

// ---- 框选 ----
/** 从哪按下、现在到哪（视口坐标），以及框住的加上原来就选中的。 */
const marquee = shallowRef<{ from: DOMPoint; to: DOMPoint; ids: readonly string[] } | null>(null)
const marked = computed(() => marquee.value?.ids ?? selected.value)
let stopMarquee: (() => void) | null = null
onBeforeUnmount(() => stopMarquee?.())

const marqueeStyle = computed(() => {
  if (!marquee.value) return {}
  const { from, to } = marquee.value
  const viewport = viewportRef.value?.getBoundingClientRect()
  return {
    left: `${Math.min(from.x, to.x) - (viewport?.left ?? 0)}px`,
    top: `${Math.min(from.y, to.y) - (viewport?.top ?? 0)}px`,
    width: `${Math.abs(to.x - from.x)}px`,
    height: `${Math.abs(to.y - from.y)}px`,
  }
})

function frameSelect(event: PointerEvent, click: () => void): void {
  const from = new DOMPoint(event.clientX, event.clientY)
  const kept = isAdditive(event) ? selected.value : []
  stopMarquee = trackPointerDrag(event, {
    threshold: CLICK_SLOP,
    onMove: ({ clientX, clientY }) => {
      if (!table.value) return
      const within = entitiesWithin(table.value, toTable(from.x, from.y), toTable(clientX, clientY))
      marquee.value = { from, to: new DOMPoint(clientX, clientY), ids: [...new Set([...kept, ...within])] }
    },
    onEnd: (end, dragged) => {
      stopMarquee = null
      if (end?.type === 'pointerup') {
        if (marquee.value) selected.value = marquee.value.ids
        else if (!dragged) click()
      }
      marquee.value = null
    },
  })
}

// ---- 操作轮盘 ----
const wheel = useOcstateWheel(key => run(key as OcstateCommand | SourceCommand))
const wheelItems = (): OcActionDefinition[] =>
  props.actions.menu(selected.value).filter((item): item is OcActionDefinition => item.type !== 'divider')
/** 靠边时往里挪，免得露不全；选哪一项只看从按下的地方往哪移，不受影响。 */
const wheelView = computed(() => {
  const view = wheel.shown.value
  const viewport = view && viewportRef.value?.getBoundingClientRect()
  if (!view || !viewport) return null
  const inside = (at: number, size: number) => clamp(at, WHEEL_RADIUS, Math.max(WHEEL_RADIUS, size - WHEEL_RADIUS))
  return { ...view, x: inside(view.x - viewport.left, viewport.width), y: inside(view.y - viewport.top, viewport.height) }
})

/** 双击实物选中整摞，双击桌面复位视图。 */
function handleDoubleClick(event: MouseEvent): void {
  const hit = hitAt(event)
  if (table.value && hit && hit !== table.value.root.id) selected.value = pileOf(table.value, hit)
  else resetView()
}

const menu = useContextMenu()
function openMenu(event: MouseEvent | KeyboardEvent): void {
  menu.trigger(event, () => props.actions.menu(selected.value), key => run(key as OcstateCommand | SourceCommand))
}

function handleKeydown(event: KeyboardEvent): void {
  // 工具条里的文本框也在画布内
  if (event.target instanceof HTMLInputElement || !board.value || !table.value) return
  if (event.key === 'Escape' && (marquee.value || wheel.shown.value)) {
    stopMarquee?.()
    wheel.close()
    event.preventDefault()
    return
  }
  if (event.key === ' ') {
    panKey.value = true
    event.preventDefault()
    return
  }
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
  user-select: none;
  touch-action: none;
}

.ocstate-canvas:focus-visible {
  box-shadow: inset var(--oc-focus-ring);
}

.ocstate-canvas.can-pan {
  cursor: grab;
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

/* 和 OcstateNodeView 同一套坐标和框线画法 */
.ocstate-canvas__area {
  position: absolute;
  top: 0;
  left: 0;
  background: color-mix(in srgb, var(--oc-fg-default) 3%, transparent);
  box-shadow: inset 0 0 0 calc(var(--oc-border-width) / var(--ocstate-zoom)) var(--oc-border-strong);
  transform-origin: 0 0;
}

.ocstate-canvas__area.is-mine {
  background: var(--oc-bg-accent-subtle);
  box-shadow: inset 0 0 0 calc(var(--oc-border-width) / var(--ocstate-zoom)) var(--oc-border-accent);
}

.ocstate-canvas__area-name {
  position: absolute;
  top: 0;
  left: 0;
  padding: var(--oc-space-2xs) var(--oc-space-xs);
  color: var(--oc-fg-muted);
  font-size: var(--oc-text-xs);
  white-space: nowrap;
  transform: scale(calc(1 / var(--ocstate-zoom)));
  transform-origin: left top;
}

.ocstate-canvas__marquee {
  position: absolute;
  box-sizing: border-box;
  border: var(--oc-border-width) solid var(--oc-border-accent);
  background: var(--oc-bg-accent-subtle);
  pointer-events: none;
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
