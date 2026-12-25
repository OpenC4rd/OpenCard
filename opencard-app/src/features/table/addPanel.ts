/** 往桌上加一块玩家面板：就是新建一个有不给别人看的槽位的物体，放在不挡东西的地方。 */
import { hasClosedSlot, ownEntry, type OcstateDocument } from '../../entities/ocstate/ocstate'
import type { OcstateOp } from '../../entities/ocstate/ocstateOps'
import { buildOcstateScene } from '../../entities/ocstate/ocstateScene'
import { transformPoint, type Matrix2D } from '../card-rendering/geometry/matrix2d'
import type { PlacedTable } from '../ocstate/ocstateGeometry'

/** 找空位时每次挪多远，和离旁边的东西至少多远，毫米。 */
const STEP = 10
const GAP = 5

interface Box { left: number; top: number; right: number; bottom: number }

/** 转过以后的外框，桌面坐标。 */
function boxOf(matrix: Matrix2D, { w, h }: { w: number; h: number }): Box {
  const corners = [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => transformPoint(matrix, { x, y }))
  const [xs, ys] = [corners.map(({ x }) => x), corners.map(({ y }) => y)]
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) }
}
const overlap = (a: Box, b: Box): number =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
const contains = (outer: Box, inner: Box): boolean =>
  outer.left <= inner.left && outer.top <= inner.top && outer.right >= inner.right && outer.bottom >= inner.bottom

/** 从 0 起每隔一步一个位置，放得下时整个都在里面；放不下只有居中一个。 */
const steps = (size: number, room: number): number[] =>
  (size > room ? [(room - size) / 2] : Array.from({ length: Math.floor((room - size) / STEP) + 1 }, (_, step) => step * STEP))

/** 桌面最大的自由摆放槽位里挡住东西最少的地方，靠下靠左的优先；没有这种槽位时返回 null。 */
export function addPanelOp(document: OcstateDocument, table: PlacedTable, id: string): OcstateOp | null {
  const { root } = table
  const desk = ownEntry(document.entities, root.id)?.object
  // 牌桌没带这种物体时主机会补上一种
  const object = Object.keys(document.objects).find(key => key !== desk && hasClosedSlot(document.objects[key]))
  const slot = root.slots.filter(({ arrange, view }) => arrange === 'free' && !view).sort((a, b) => b.w * b.h - a.w * a.h)[0]
  if (!object || !slot) return null
  const { w, h } = buildOcstateScene({ ...document, root: 'new', entities: { new: { object } } }).root!
  const inside = (rect: { x: number; y: number; w: number; h: number }): Box =>
    ({ left: rect.x, top: rect.y, right: rect.x + rect.w, bottom: rect.y + rect.h })
  const taken = [
    ...root.slots.filter(other => other !== slot).map(inside).filter(box => !contains(box, inside(slot))),
    ...slot.children.map(node => boxOf(table.nodes.get(node.id)!.matrix, node)),
  ]
  let best: { x: number; y: number; cost: number } | null = null
  for (const y of steps(h, slot.h).map(up => (h > slot.h ? up : slot.h - h - up))) {
    for (const x of steps(w, slot.w)) {
      const spot = inside({ x: slot.x + x - GAP, y: slot.y + y - GAP, w: w + GAP * 2, h: h + GAP * 2 })
      const cost = taken.reduce((sum, box) => sum + overlap(box, spot), 0)
      if (!best || cost < best.cost) best = { x, y, cost }
    }
  }
  // 垫在最下面，挡不住别的东西
  return { type: 'create', id, object, to: { owner: root.id, slot: slot.name, index: 0, x: best!.x + w / 2, y: best!.y + h / 2 } }
}
