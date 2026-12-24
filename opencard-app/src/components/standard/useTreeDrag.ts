/**
 * 树的拖放：跟手的虚影、落点与高亮、贴边滚动、Esc 取消。
 * 能不能放、会发生什么由 `dropRule` 说；拖出树以后由指针下登记过的落点说。这里只把落点报出去，不碰数据。
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef, watch } from 'vue'
import { useExternalFileDrop, type ExternalDropZone } from '../../shared/ui/drop/externalFileDrop'
import { nodeDropZoneAt, type NodeDropZone } from '../../shared/ui/drop/nodeDrop'
import { edgeScrollSpeed, nodeDragCurve } from '../../shared/ui/node/nodeDragGeometry'
import type {
  OcNode,
  OcNodeDropRule,
  OcNodeExternalDropEvent,
  OcNodeKey,
  OcNodeLanding,
  OcNodeMoveEvent,
} from '../../shared/ui/node/node.types'
import { prefersReducedMotion } from '../../shared/ui/foundation/prefersReducedMotion'
import { trackPointerDrag } from '../../shared/ui/pointerDrag'

const DRAG_THRESHOLD = 4

/** 全局开关：拖动时要不要说明会发生什么、为什么不能放。 */
export const dragHintsVisible = ref(true)

/** 浮层自己订阅它，指针移动时不牵动整棵树重绘。 */
export type TreeDragPreview = {
  node: OcNode | null
  count: number
  /** 会发生什么，或不能放的理由；不能放又没有理由时为空。 */
  label: string
  allowed: boolean
  /** 已经松手，只剩收线的动画。 */
  closing: boolean
  x: number
  y: number
  /** 指针在起点上方；卡片跟着放到上方，不压连线。 */
  above: boolean
  curve: ReturnType<typeof nodeDragCurve> | null
}

type UseTreeDragOptions = {
  root: () => HTMLElement | null
  row: (key: OcNodeKey) => HTMLElement | undefined
  items: () => ReadonlyMap<OcNodeKey, OcNode>
  selectedKeys: () => readonly OcNodeKey[]
  dropRule: () => OcNodeDropRule | undefined
  externalDrop: () => boolean
  onMove: (event: OcNodeMoveEvent) => void
  onExternalDrop: (event: OcNodeExternalDropEvent) => void
}

export function useTreeDrag(options: UseTreeDragOptions) {
  const draggedKeys = shallowRef<readonly OcNodeKey[]>([])
  const landing = shallowRef<OcNodeLanding | null>(null)
  const preview = shallowReactive<TreeDragPreview>({
    node: null, count: 0, label: '', allowed: false, closing: false, x: 0, y: 0, above: false, curve: null,
  })
  /** 指针所指的位置；规则只在它变化时重新求值。 */
  let hovered: OcNodeLanding | null = null
  /** 指针拖出树以后停在哪个登记过的落点上。 */
  let zone: NodeDropZone | null = null
  let abort: (() => void) | null = null
  let frame = 0
  /** 按下的位置，`y` 按内容算，滚动后仍指着原来那一行。 */
  let origin = { x: 0, y: 0 }
  /** 连线此刻的起点（视口坐标）。 */
  let curveStart = { x: 0, y: 0 }
  let rowHeight = 0
  let clickSuppressed = false

  function isDraggable(key: OcNodeKey): boolean {
    const node = options.items().get(key)
    return Boolean(node?.draggable && !node.disabled)
  }

  function start(event: PointerEvent, key: OcNodeKey): void {
    clickSuppressed = false
    if (event.button !== 0 || !isDraggable(key)) return
    if (event.target instanceof Element && event.target.closest('[data-tree-interactive="true"]')) return
    abort?.()
    abort = trackPointerDrag(event, {
      threshold: DRAG_THRESHOLD,
      onMove: (move) => {
        if (draggedKeys.value.length === 0) begin(key, event)
        preview.x = move.clientX
        preview.y = move.clientY
        resolve(move.clientX, move.clientY)
      },
      onEnd: finish,
    })
  }

  function begin(key: OcNodeKey, press: PointerEvent): void {
    const selected = options.selectedKeys()
    draggedKeys.value = selected.includes(key) ? selected.filter(isDraggable) : [key]
    preview.node = options.items().get(key) ?? null
    preview.count = draggedKeys.value.length
    preview.label = ''
    preview.allowed = false
    preview.closing = false
    cancelAnimationFrame(frame)
    const root = options.root()
    rowHeight = options.row(key)?.getBoundingClientRect().height ?? 0
    if (root) origin = { x: press.clientX, y: press.clientY - root.getBoundingClientRect().top + root.scrollTop }
    clickSuppressed = true
    window.addEventListener('keydown', cancelOnEscape, true)
    let previous = performance.now()
    const tick = (now: number) => {
      autoScroll(now - previous)
      previous = now
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
  }

  /** 只有真的松手才算数：失焦、取消和 Esc 也会走到这里。 */
  function finish(event: PointerEvent | null): void {
    abort = null
    const keys = draggedKeys.value
    const target = landing.value
    if (keys.length === 0) return
    window.removeEventListener('keydown', cancelOnEscape, true)
    cancelAnimationFrame(frame)
    const outside = zone && preview.allowed ? zone : null
    const released = event?.type === 'pointerup'
    if (released) outside?.onDrop()
    draggedKeys.value = []
    clearLanding()
    retract(released && Boolean(target ?? outside))
    if (released && target) options.onMove({ keys, ...target })
  }

  /** 收线：放成了从起点往落点收，没放成就从箭头退回起点，卡片跟着退回去。 */
  function retract(dropped: boolean): void {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--oc-duration-layout')
    const duration = prefersReducedMotion() ? 0 : Number.parseFloat(raw) || 0
    if (!preview.curve || duration <= 0) {
      preview.node = null
      return
    }
    const from = curveStart
    const to = { x: preview.x, y: preview.y }
    const started = performance.now()
    preview.closing = true
    const tick = (now: number) => {
      const progress = Math.min(1, Math.max(0, (now - started) / duration))
      if (progress === 1) {
        preview.node = null
        return
      }
      const eased = 1 - (1 - progress) ** 3
      preview.curve = dropped ? nodeDragCurve(from, to, eased) : nodeDragCurve(from, to, 0, 1 - eased)
      preview.x = preview.curve.tip.x
      preview.y = preview.curve.tip.y
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
  }

  function cancelOnEscape(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    abort?.()
  }

  /** 每帧都重新认一次落点：自动滚动和滚轮都会让指针下换一行。 */
  function autoScroll(elapsed: number): void {
    const root = options.root()
    if (!root) return
    const rect = root.getBoundingClientRect()
    if (preview.x >= rect.left && preview.x <= rect.right) {
      const step = Math.round(edgeScrollSpeed(preview.y, rect.top, rect.bottom, rowHeight) * elapsed)
      if (step !== 0) root.scrollTop += step
    }
    resolve(preview.x, preview.y)
  }

  /** 指针在自己的哪一行、行内哪一段。别的树的行不算，它们的 key 在这里没有意义。 */
  function locate(x: number, y: number): OcNodeLanding | null {
    const root = options.root()
    const element = document.elementFromPoint(x, y)
    if (!root || !element || !root.contains(element)) return null
    const row = element.closest<HTMLElement>('[data-oc-tree-key]')
    if (!row) return { targetKey: null, position: 'inside' }
    const rect = row.getBoundingClientRect()
    const ratio = rect.height > 0 ? (y - rect.top) / rect.height : 0.5
    return {
      targetKey: row.dataset.ocTreeKey ?? null,
      position: ratio < 0.25 ? 'before' : ratio > 0.75 ? 'after' : 'inside',
    }
  }

  function resolve(x: number, y: number): void {
    const next = locate(x, y)
    enterZone(next || draggedKeys.value.length === 0 ? null : nodeDropZoneAt(x, y))
    if (zone) {
      const plan = zone.onHover(draggedKeys.value, { x, y })
      preview.label = explain(plan)
      preview.allowed = Boolean(plan && 'label' in plan)
    } else if (next?.targetKey !== hovered?.targetKey || next?.position !== hovered?.position) {
      hovered = next
      const rule = options.dropRule()
      const plan = next && rule ? rule({ keys: draggedKeys.value, ...next }) : null
      const accepted = plan && 'label' in plan ? plan : null
      landing.value = rule ? accepted && (accepted.landing ?? next) : next
      preview.label = explain(plan)
      preview.allowed = landing.value !== null
    }
    preview.curve = resolveCurve(x, y)
  }

  const explain = (plan: ReturnType<OcNodeDropRule>): string => (plan ? 'label' in plan ? plan.label : plan.denied : '')

  /** 换到另一个落点（或离开）时，树里和落点上的提示都从头来过。 */
  function enterZone(next: NodeDropZone | null): void {
    if (next === zone) return
    zone?.onExit()
    zone = next
    hovered = null
    landing.value = null
    preview.label = ''
    preview.allowed = false
  }

  function clearLanding(): void {
    enterZone(null)
    hovered = null
    landing.value = null
  }

  function resolveCurve(x: number, y: number): TreeDragPreview['curve'] {
    const root = options.root()
    if (!root || draggedKeys.value.length === 0) return null
    const { top, bottom } = root.getBoundingClientRect()
    const from = curveStart = { x: origin.x, y: Math.max(top, Math.min(bottom, top + origin.y - root.scrollTop)) }
    preview.above = y < from.y
    return Math.hypot(x - from.x, y - from.y) < rowHeight / 2 ? null : nodeDragCurve(from, { x, y })
  }

  const externalDropZone: ExternalDropZone = {
    contains: element => options.root()?.contains(element) ?? false,
    onHover: point => resolve(point.x, point.y),
    onExit: clearLanding,
    onDrop: (paths, point) => {
      resolve(point.x, point.y)
      const target = landing.value ?? hovered
      if (!target) return false
      options.onExternalDrop({ ...target, payload: paths })
      return true
    },
  }
  let disposeZone: (() => void) | undefined
  function syncZone(): void {
    disposeZone?.()
    disposeZone = options.externalDrop() ? useExternalFileDrop().registerZone(externalDropZone) : undefined
  }
  onMounted(syncZone)
  watch(options.externalDrop, syncZone)
  onBeforeUnmount(() => {
    abort?.()
    cancelAnimationFrame(frame)
    disposeZone?.()
  })

  return {
    preview,
    start,
    isRootDrop: computed(() => landing.value !== null && landing.value.targetKey === null),
    /** 拖动松手后浏览器还会补一次点击，那一次不算选中。 */
    suppressesClick: () => clickSuppressed,
    resolveRowClass: (key: OcNodeKey): Record<string, boolean> => {
      const position = landing.value?.targetKey === key ? landing.value.position : null
      return {
        'is-drag-source': draggedKeys.value.includes(key),
        'is-drop-before': position === 'before',
        'is-drop-inside': position === 'inside',
        'is-drop-after': position === 'after',
      }
    },
  }
}
