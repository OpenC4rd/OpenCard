/** 拖着东西在桌上移动时，松手会放到哪、放成什么样。提示和执行都用这里算出来的同一份结果。 */
import type { OcstateDocument } from '../../entities/ocstate/ocstate'
import { placesBefore, type OcstatePlace } from '../../entities/ocstate/ocstateOps'
import { arrangeSlot, buildOcstateScene, type OcstateSceneNode, type OcstateSceneSlot } from '../../entities/ocstate/ocstateScene'
import { invertMatrix, transformPoint, type Point2D } from '../card-rendering/geometry/matrix2d'
import { angleOf, keepInside, sameSize, slotAt, tenth, type PlacedSlot, type PlacedTable } from './ocstateGeometry'

export interface DragItem {
  id: string
  node: OcstateSceneNode
  /** 中心离按下的地方多远（桌面坐标，毫米）；从树里拖来的都是 0，所以会叠成一摞。 */
  dx: number
  dy: number
  /** 在桌面上看转了多少度，含所在的东西转的。 */
  angle: number
}

export interface DropPlan {
  target: PlacedSlot
  /** 和拖着的东西一一对应，按顺序执行。 */
  places: OcstatePlace[]
  /** 叠上去的那一摞原来有几个；没有叠上去是 0。 */
  pile: number
  /** 自由摆放时按住的那个会落在哪。 */
  at?: { x: number; y: number }
  /** 放进一排里时，插在谁前面；没有就在最后。 */
  before?: string
  /** 松手后的样子，位置相对目标槽位。 */
  landing: OcstateSceneNode[]
}

/** 同一处叠着的只画最上面那个：一摞八十张牌不用画八十遍。 */
const visible = (nodes: OcstateSceneNode[]): OcstateSceneNode[] =>
  [...new Map(nodes.map(node => [`${node.cx} ${node.cy}`, node])).values()]

/** 从桌上拿起一个；`from` 是按住的地方。 */
export function tableItem(table: PlacedTable, id: string, from: Point2D): DragItem | null {
  const { node, parent } = table.nodes.get(id) ?? {}
  if (!node || !parent) return null
  const center = transformPoint(parent.matrix, { x: node.cx, y: node.cy })
  return { id, node, dx: center.x - from.x, dy: center.y - from.y, angle: angleOf(parent.matrix) + node.rotation }
}

/** 拿起一个不在桌上的。 */
export function looseItem(document: OcstateDocument, id: string): DragItem {
  const node = buildOcstateScene({ ...document, root: id }).root!
  return { id, node, dx: 0, dy: 0, angle: node.rotation }
}

/** 拿在手里的样子，位置相对指针：拿起来以后不再变，拖动时只移动整体。 */
export const heldNodes = (items: readonly DragItem[]): OcstateSceneNode[] =>
  visible(items.map(({ node, dx, dy, angle }) => ({ ...node, cx: dx, cy: dy, x: dx - node.w / 2, y: dy - node.h / 2, rotation: angle })))

/** 把 `added` 放进槽位里的 `at` 处，照真正的排法排好；`centers` 是它们写的坐标。 */
function arranged(
  slot: OcstateSceneSlot, rest: readonly OcstateSceneNode[], added: readonly OcstateSceneNode[], at: number,
  centers: ReadonlyMap<string, { x?: number; y?: number }> = new Map(),
): OcstateSceneSlot {
  const children = [...rest, ...added].map(node => ({ ...node }))
  children.splice(at, 0, ...children.splice(rest.length))
  const own = new Map(rest.map(({ id, cx, cy }) => [id, { x: cx, y: cy }]))
  const next = { ...slot, children }
  arrangeSlot(next, id => centers.get(id) ?? own.get(id))
  // 没挪位置的沿用原来的对象，几百张牌的桌子也只重画动了的
  const before = new Map(rest.map(node => [node.id, node]))
  next.children = children.map((node) => {
    const old = before.get(node.id)
    return old && old.x === node.x && old.y === node.y && old.cx === node.cx && old.cy === node.cy
      && old.covered === node.covered ? old : node
  })
  return next
}

/** 东西拿在手里时桌上的样子：原处已经空出来，正指着的那一排给它们让出位置。没变的部分沿用原来的对象，不会重画。 */
export function boardWhile(node: OcstateSceneNode, items: readonly DragItem[], plan: DropPlan | null): OcstateSceneNode {
  const held = new Set(items.map(item => item.id))
  const visit = (current: OcstateSceneNode): OcstateSceneNode => {
    let changed = false
    const slots = current.slots.map((slot) => {
      const rest = slot.children.filter(child => !held.has(child.id)).map(visit)
      const opens = plan?.target.slot === slot && slot.arrange === 'row'
      if (!opens && rest.length === slot.children.length && rest.every((child, index) => child === slot.children[index])) return slot
      changed = true
      if (!opens) return arranged(slot, rest, [], 0)
      const at = plan.before === undefined ? rest.length : rest.findIndex(child => child.id === plan.before)
      const next = arranged(slot, rest, items.map(item => item.node), at)
      return { ...next, children: next.children.filter(child => !held.has(child.id)) }
    })
    return changed ? { ...current, slots } : current
  }
  return visit(node)
}

/** `items` 从下到上，`lead` 是按住的那个；`snap` 是多近算叠到同样大小的东西上（毫米）。这里没有槽位时返回 null。 */
export function planDrop(
  table: PlacedTable,
  items: readonly DragItem[],
  lead: DragItem,
  point: Point2D,
  snap: number,
): DropPlan | null {
  const skip = new Set(items.map(item => item.id))
  const target = slotAt(table, point, skip)
  if (!target) return null
  const { owner, slot, matrix } = target
  const others = slot.children.filter(child => !skip.has(child.id))
  const toSlot = invertMatrix(matrix)
  const centerOf = ({ dx, dy }: DragItem) => transformPoint(toSlot, { x: point.x + dx, y: point.y + dy })
  const center = centerOf(lead)
  const distance = (node: OcstateSceneNode) => Math.hypot(node.cx - center.x, node.cy - center.y)

  let places: OcstatePlace[]
  /** 叠在谁上面；插到谁前面（没有就在最上面）。 */
  let base: OcstateSceneNode | undefined
  let next: OcstateSceneNode | undefined
  let origin: DropPlan['at']
  if (slot.arrange === 'free') {
    base = others.filter(other => sameSize(other, lead.node) && distance(other) <= snap)
      .sort((left, right) => distance(left) - distance(right))[0]
    // 成摞看的是坐标完全相等，所以直接抄同伴的坐标，不重新取整
    const lands = base ? { x: base.cx, y: base.cy } : { x: tenth(center.x), y: tenth(center.y) }
    const along = (axis: 'x' | 'y', size: number) => keepInside(items.map((item) => {
      const own = centerOf(item)[axis]
      return own === center[axis] ? lands[axis] : tenth(lands[axis] + own - center[axis])
    }), size, Boolean(base))
    const [xs, ys] = [along('x', slot.w), along('y', slot.h)]
    places = items.map((_, order) => ({ owner, slot: slot.name, x: xs[order], y: ys[order] }))
    const led = items.indexOf(lead)
    origin = { x: xs[led], y: ys[led] }
  } else {
    if (slot.arrange === 'row') next = others.find(other => other.cx >= center.x)
    else base = others[0]
    places = placesBefore({ owner, slot: slot.name }, slot.ids, items.map(item => item.id), next?.id)
  }

  const centers = new Map(items.map(({ id }, order) => [id, places[order]]))
  const { children } = arranged(slot, others, items.map(item => item.node), next ? others.indexOf(next) : others.length, centers)

  return {
    target,
    places,
    pile: base ? others.filter(({ cx, cy }) => cx === base.cx && cy === base.cy).length : 0,
    at: origin,
    before: next?.id,
    landing: visible(children.filter(child => skip.has(child.id))),
  }
}
