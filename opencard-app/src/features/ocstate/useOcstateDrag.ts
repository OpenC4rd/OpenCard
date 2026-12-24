/**
 * 把东西拖到桌上：画布里按住的实物，或者从物体库、结构树、应用文件树里拖过来的。
 * 每次移动都算出松手会怎样并画出来，松手就照最后算出来的那一份提交。
 */
import { onBeforeUnmount, onMounted, shallowRef, watch, type Ref } from 'vue'
import { hasOwn, ownEntry, type OcstateDocument } from '../../entities/ocstate/ocstate'
import { movable } from '../../entities/ocstate/ocstateOps'
import { buildOcstateScene, type OcstateSceneNode } from '../../entities/ocstate/ocstateScene'
import { registerNodeDropZone } from '../../shared/ui/drop/nodeDrop'
import type { OcNodeDropRefusal, OcNodeKey } from '../../shared/ui/node/node.types'
import { trackPointerDrag } from '../../shared/ui/pointerDrag'
import { taskScheduler } from '../../utils/taskScheduler'
import type { Point2D } from '../card-rendering/geometry/matrix2d'
import type { OcstateBoard, OcstateEdit } from './ocstateBoard'
import { boardWhile, heldNodes, looseItem, planDrop, tableItem, type DragItem, type DropPlan } from './ocstateDrop'
import { placeScene, slotKey, type PlacedTable } from './ocstateGeometry'
import type { Pose } from './useBoardMotion'
import type { ObjectFile } from './useObjectFiles'

const DRAG_THRESHOLD = 4
/** 离同伴的中心多近算叠上去（屏幕像素）。 */
const SNAP_PIXELS = 10

interface Held {
  items: DragItem[]
  lead: DragItem
  /** 拿在手里的样子，位置相对指针。 */
  nodes: OcstateSceneNode[]
  /** 按住的地方；从树里拖来的没有原处，是原点。 */
  from: Point2D
  /** 新放上桌的是哪个物体；已经在牌桌里的不在这里。 */
  created: ReadonlyMap<string, ObjectFile>
}

export interface OcstateDrag extends Held {
  plan: DropPlan | null
  /** 东西拿起来以后，桌上剩下的样子。 */
  board: PlacedTable
  /** 松手会怎样，或者为什么不能放。 */
  hint: string
  /** 指针在桌面上的位置。 */
  point: Point2D
  /** 从树里拖来的，提示由树的连线显示。 */
  fromTree: boolean
}

interface OcstateDragOptions {
  viewport: Ref<HTMLElement | null>
  state: Pick<OcstateBoard, 'document' | 'table' | 'register' | 'hands' | 'hold'>
  /** 视口坐标 → 桌面坐标。 */
  toTable: (x: number, y: number) => Point2D
  /** 屏幕像素 / 毫米。 */
  zoom: () => number
  /** 这些树节点要放下哪些物体，一个算一份；不是物体时返回空。 */
  piecesOf?: (keys: readonly OcNodeKey[]) => ObjectFile[]
  describe: (plan: DropPlan | null) => string
  /** 有物体不能被引用时的说明。 */
  unusable: (object: ObjectFile) => string
  onDrop: (edit: Pick<OcstateEdit, 'ops' | 'references'>, ids: string[]) => void
  /** 放开了，不管放没放成：每个东西从手里的哪个位置离开。 */
  onLetGo: (from: ReadonlyMap<string, Pose>) => void
}

/** 还没用过的短编号：e1、e2…… */
function newEntityIds(document: OcstateDocument, count: number): string[] {
  const ids: string[] = []
  for (let n = 1; ids.length < count; n += 1) if (!hasOwn(document.entities, `e${n}`)) ids.push(`e${n}`)
  return ids
}

export function useOcstateDrag(options: OcstateDragOptions) {
  const { document, table, register, hands, hold } = options.state
  const drag = shallowRef<OcstateDrag | null>(null)

  let stop: (() => void) | null = null
  /** 桌上剩下的样子取决于这些，没变就不重算。 */
  let shown: readonly unknown[] = []
  let again: () => void = () => {}

  function hover(held: Held, x: number, y: number, fromTree: boolean): void {
    if (!table.value) return
    // 可能已经不在了，或者别人先拿到了
    const taken = new Set(hands?.value.flatMap(hand => hand.items.map(({ id }) => id)))
    const items = held.items.filter(({ id }) => held.created.has(id) || (ownEntry(document.value?.entities, id) && !taken.has(id)))
    if (!items.length) {
      hold?.([], 0, 0)
      drag.value = null
      stop?.()
      return
    }
    if (items.length < held.items.length) {
      held = { ...held, items, lead: items.find(({ id }) => id === held.lead.id) ?? items[items.length - 1], nodes: heldNodes(items) }
    }
    again = () => hover(held, x, y, fromTree)
    const point = options.toTable(x, y)
    const plan = planDrop(table.value, held.items, held.lead, point, SNAP_PIXELS / options.zoom())
    const row = plan?.target.slot.arrange === 'row' ? slotKey(plan.target.owner, plan.target.slot.name) : null
    const depends = [table.value, held.items, row, row && plan!.before]
    const board = drag.value && depends.every((value, index) => value === shown[index])
      ? drag.value.board
      : placeScene(boardWhile(table.value.root, held.items, plan))
    shown = depends
    hold?.(held.items.map(({ id }) => id), point.x - held.from.x, point.y - held.from.y)
    drag.value = { ...held, plan, board, hint: options.describe(plan), point, fromTree }
  }
  // 别人动了桌子，手没动也要重新算会放到哪
  watch(table, () => { if (drag.value) again() })

  function letGo(): void {
    if (!drag.value) return
    const { items, point } = drag.value
    options.onLetGo(new Map(items.map(({ id, dx, dy, angle }) => [id, { x: point.x + dx, y: point.y + dy, angle }])))
    hold?.([], 0, 0)
    drag.value = null
  }

  function release(): void {
    if (!drag.value?.plan) return
    const { items, created, plan: { places } } = drag.value
    const registered = register?.(created.values())
    const ops = items.map(({ id }, order): OcstateEdit['ops'][number] => {
      const object = created.get(id)
      const to = places[order]
      return object ? { type: 'create', id, object: registered!.keys.get(object.folder)!, to } : { type: 'move', id, to }
    })
    options.onDrop({ ops, references: registered?.references }, items.map(({ id }) => id))
  }

  // ---- 画布里按住的实物 ----
  const cancelOnEscape = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || !drag.value) return
    event.preventDefault()
    event.stopPropagation()
    stop?.()
  }

  /** 按住 `pressed` 拖动 `selected`；没拖起来就松手算点击。 */
  function press(event: PointerEvent, pressed: string, selected: readonly string[], onClick: () => void): void {
    const placed = table.value
    if (!document.value || !placed) return
    const start = options.toTable(event.clientX, event.clientY)
    const items = movable(document.value, placed.root.id, selected).flatMap(id => tableItem(placed, id, start) ?? [])
    const lead = items.find(item => item.id === pressed) ?? items[items.length - 1]
    const held = { items, lead, from: start, nodes: heldNodes(items), created: new Map() }
    const moves = taskScheduler.frame<PointerEvent>(move => hover(held, move.clientX, move.clientY, false))
    window.addEventListener('keydown', cancelOnEscape, true)
    stop = trackPointerDrag(event, {
      threshold: DRAG_THRESHOLD,
      onMove: moves.schedule,
      onEnd: (end, dragged) => {
        stop = null
        window.removeEventListener('keydown', cancelOnEscape, true)
        const released = end?.type === 'pointerup'
        if (released) moves.flush()
        else moves.cancel()
        // 桌子可能刚变过，照现在的样子再算一遍
        if (released && drag.value) again()
        if (released && dragged) release()
        letGo()
        if (released && !dragged) onClick()
      },
    })
  }

  // ---- 从树里拖过来的 ----
  const loose = (node: OcstateSceneNode, id: string): DragItem => ({ id, node: { ...node, id }, dx: 0, dy: 0, angle: node.rotation })

  /** 结构树的节点键就是实物的 id，其余的是物体；都不是就不收。 */
  function pickUp(keys: readonly OcNodeKey[]): Held | OcNodeDropRefusal | null {
    const current = document.value
    if (!current) return null
    const pack = (items: DragItem[], created: ReadonlyMap<string, ObjectFile>): Held | null =>
      (items.length ? { items, lead: items[items.length - 1], from: { x: 0, y: 0 }, nodes: heldNodes(items), created } : null)
    if (keys.every(key => ownEntry(current.entities, key))) {
      const ids = movable(current, table.value?.root.id, keys)
      return pack(ids.map(id => looseItem(current, id)), new Map())
    }
    const objects = options.piecesOf?.(keys) ?? []
    const blocked = objects.find(object => !object.reference)
    if (blocked) return { denied: options.unusable(blocked) }
    const ids = newEntityIds(current, objects.length)
    const nodes = new Map([...new Set(objects)].map(object => [object, buildOcstateScene({
      ...current, root: 'new', objects: { new: object }, entities: { new: { object: 'new' } },
    }).root!]))
    return pack(
      objects.map((object, order) => loose(nodes.get(object)!, ids[order])),
      new Map(objects.map((object, order) => [ids[order], object])),
    )
  }

  let heldKeys: readonly OcNodeKey[] | null = null
  let held: ReturnType<typeof pickUp> = null
  let unregister: (() => void) | undefined
  onMounted(() => {
    unregister = registerNodeDropZone({
      contains: element => options.viewport.value?.contains(element) ?? false,
      onHover(keys, { x, y }) {
        if (keys !== heldKeys) held = pickUp(keys)
        heldKeys = keys
        if (!held || 'denied' in held) return held
        hover(held, x, y, true)
        if (!drag.value) return null
        return drag.value.plan ? { label: drag.value.hint } : { denied: drag.value.hint }
      },
      onDrop() {
        release()
        letGo()
      },
      onExit() {
        heldKeys = null
        hold?.([], 0, 0)
        drag.value = null
      },
    })
  })
  onBeforeUnmount(() => {
    stop?.()
    unregister?.()
  })

  return { drag, press }
}
