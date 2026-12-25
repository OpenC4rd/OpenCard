/**
 * 把 ocstate 文档展开成可直接绘制的场景树：从根 entity 出发，按当前面的 layout 摆放槽位里的东西。
 * 坐标单位都是毫米；节点坐标相对所在槽位，槽位坐标相对所属节点。出问题的地方按规格兜底并记一条警告。
 */
import {
  closedView,
  containedEntities,
  hasOwn,
  ownEntry,
  type OcstateArrange,
  type OcstateDocument,
  type OcstateEntity,
  type OcstateFace,
  type OcstateLayoutSlot,
  type OcstateObject,
  type OcstateSlot,
} from './ocstate'

export type OcstateIssueCode =
  | 'root-missing'
  | 'object-missing'
  | 'face-missing'
  | 'layout-slot-unknown'
  | 'entity-slot-unknown'
  | 'entity-missing'
  | 'entity-repeated'
  | 'cycle'

export interface OcstateIssue {
  code: OcstateIssueCode
  /** 出问题的 entity；root-missing 时为空。 */
  entity?: string
  /** 涉及的名字：object、面、槽位或被引用的 entity。 */
  name?: string
}

/** 中心点相同的几个东西叠成一摞；`x`、`y` 是最上面那张最靠右下的角，数量标在那里。 */
export interface OcstateScenePile {
  x: number
  y: number
  count: number
}

export interface OcstateSceneSlot {
  name: string
  x: number
  y: number
  w: number
  h: number
  arrange: OcstateArrange
  /** 对主人以外的人不是都看得见。 */
  view?: OcstateSlot['view']
  /** 看不见里面，只知道有几个。 */
  count?: number
  /** 文件里写的全部内容，含画不出来的和正被拿着的；算序号要照它。 */
  ids: readonly string[]
  children: OcstateSceneNode[]
  piles: OcstateScenePile[]
}

export interface OcstateSceneNode {
  id: string
  x: number
  y: number
  w: number
  h: number
  /** 中心点；成摞时不含每层的错位，同一摞的都一样。 */
  cx: number
  cy: number
  rotation: number
  image?: string
  /** object 或面缺失时画的占位框。 */
  placeholder: boolean
  /** 主人的玩家编号。 */
  player?: string
  /** 埋在一摞里，被最上面那张完全盖住，不用画。 */
  covered?: boolean
  slots: OcstateSceneSlot[]
}

export interface OcstateScene {
  root: OcstateSceneNode | null
  issues: OcstateIssue[]
}

/** object 缺失时占位框的边长（毫米）。 */
const PLACEHOLDER_SIZE = 20
/** 一摞里每多一层的错位（毫米），最多错 12 层。 */
const STACK_OFFSET = 0.35
const STACK_OFFSET_LIMIT = 12
/** row 里相邻两个东西之间的最大间隙（毫米）。 */
const ROW_GAP = 2

const finite = (value: unknown, fallback = 0): number =>
  (typeof value === 'number' && Number.isFinite(value) ? value : fallback)

/** 排好槽位里每个东西的位置（相对槽位左上角）。`center` 只给自由摆放的槽位用，没写坐标的放在正中间。 */
export function arrangeSlot(slot: OcstateSceneSlot, center: (id: string) => { x?: number; y?: number } | undefined): void {
  const items = slot.children
  slot.piles = []
  if (slot.arrange === 'row') {
    const total = items.reduce((sum, item) => sum + item.w, 0)
    const gap = items.length > 1 ? Math.min(ROW_GAP, (slot.w - total) / (items.length - 1)) : 0
    let x = Math.max(0, (slot.w - total - gap * (items.length - 1)) / 2)
    for (const item of items) {
      item.x = x
      item.y = (slot.h - item.h) / 2
      item.cx = x + item.w / 2
      item.cy = slot.h / 2
      x += item.w + gap
    }
    return
  }
  const piles = new Map<string, OcstateScenePile>()
  const layers = new Map<OcstateScenePile, OcstateSceneNode[]>()
  for (const item of items) {
    const own = slot.arrange === 'free' ? center(item.id) : undefined
    item.cx = finite(own?.x, slot.w / 2)
    item.cy = finite(own?.y, slot.h / 2)
    const key = `${item.cx} ${item.cy}`
    const pile = piles.get(key) ?? { x: 0, y: 0, count: 0 }
    piles.set(key, pile)
    if (pile.count) layers.get(pile)!.push(item)
    else layers.set(pile, [item])
    const offset = Math.min(pile.count, STACK_OFFSET_LIMIT) * STACK_OFFSET
    item.x = item.cx - item.w / 2 + offset
    item.y = item.cy - item.h / 2 - offset
    pile.count += 1
    // 转过之后四个角里最靠右下的一个；用外框的角的话，斜放时会飘到牌外
    const turn = item.rotation * Math.PI / 180
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
    const x = (cos + sin < 0 ? -item.w : item.w) / 2
    const y = (cos - sin < 0 ? -item.h : item.h) / 2
    pile.x = item.cx + offset + x * cos - y * sin
    pile.y = item.cy - offset + x * sin + y * cos
  }
  slot.piles = [...piles.values()].filter(pile => pile.count > 1)
  // 错位到头以后的都在同一处，只看得见最上面那张
  for (const layer of layers.values()) {
    const top = layer[layer.length - 1]
    layer.forEach((item, level) => {
      if (level >= STACK_OFFSET_LIMIT && item !== top && top.image
        && item.w === top.w && item.h === top.h && item.rotation === top.rotation) item.covered = true
      else delete item.covered
    })
  }
}

/** 不在任何槽位里、装的东西最多的 entity。 */
function deriveRoot(document: OcstateDocument): string | undefined {
  const contained = containedEntities(document.entities)
  const size = (id: string, seen: Set<string>): number => {
    if (seen.has(id)) return 0
    seen.add(id)
    const slots = Object.values(ownEntry(document.entities, id)?.slots ?? {})
    return 1 + slots.reduce((sum, ids) => sum + (Array.isArray(ids) ? ids.reduce((n, child) => n + size(child, seen), 0) : 0), 0)
  }
  let best: string | undefined
  let bestSize = -1
  for (const id of Object.keys(document.entities)) {
    if (contained.has(id)) continue
    const current = size(id, new Set())
    if (current > bestSize) [best, bestSize] = [id, current]
  }
  return best
}

function resolveFace(id: string, entity: OcstateEntity, object: OcstateObject, issues: OcstateIssue[]): OcstateFace | undefined {
  const faces = object.faces ?? {}
  const names = Object.keys(faces)
  const chosen = ownEntry(faces, entity.face)
  if (chosen) return chosen
  if (entity.face !== undefined || names.length !== 1) issues.push({ code: 'face-missing', entity: id, name: entity.face })
  return names.length ? faces[names[0]] : undefined
}

export function buildOcstateScene(document: OcstateDocument): OcstateScene {
  const issues: OcstateIssue[] = []
  const placed = new Set<string>()

  function visit(id: string, ancestors: Set<string>): OcstateSceneNode | null {
    if (ancestors.has(id)) {
      issues.push({ code: 'cycle', entity: id })
      return null
    }
    if (placed.has(id)) {
      issues.push({ code: 'entity-repeated', entity: id })
      return null
    }
    const entity = document.entities[id]
    placed.add(id)
    const object = ownEntry(document.objects, entity.object)
    if (!object) issues.push({ code: 'object-missing', entity: id, name: String(entity.object ?? '') })
    const face = object && resolveFace(id, entity, object, issues)
    const w = face ? finite(face.w) : PLACEHOLDER_SIZE
    const h = face ? finite(face.h) : PLACEHOLDER_SIZE
    const node: OcstateSceneNode = {
      id,
      x: 0,
      y: 0,
      w,
      h,
      cx: w / 2,
      cy: h / 2,
      rotation: finite(entity.rotation),
      ...(face?.image && { image: face.image }),
      placeholder: !face,
      ...(typeof entity.player === 'string' && { player: entity.player }),
      slots: [],
    }
    if (!object || !face) return node
    const logical = object.slots ?? {}
    const contents = entity.slots ?? {}
    for (const name of Object.keys(contents)) {
      if (!hasOwn(logical, name)) issues.push({ code: 'entity-slot-unknown', entity: id, name })
    }
    const inside = new Set(ancestors).add(id)
    for (const [name, rect] of Object.entries(face.layout ?? {}) as [string, OcstateLayoutSlot][]) {
      if (!hasOwn(logical, name)) {
        issues.push({ code: 'layout-slot-unknown', entity: id, name })
        continue
      }
      const ids = ownEntry(contents, name)
      const childIds = Array.isArray(ids) ? ids : []
      const view = closedView(logical[name])
      const count = finite(ownEntry(entity.counts, name))
      const slot: OcstateSceneSlot = {
        name,
        x: finite(rect.x),
        y: finite(rect.y),
        w: finite(rect.w),
        h: finite(rect.h),
        arrange: rect.arrange === 'row' || rect.arrange === 'free' ? rect.arrange : 'stack',
        ...(view && { view }),
        ...(count && { count }),
        ids: childIds,
        children: [],
        piles: [],
      }
      for (const childId of childIds) {
        if (!ownEntry(document.entities, childId)) {
          issues.push({ code: 'entity-missing', entity: id, name: childId })
          continue
        }
        const child = visit(childId, inside)
        if (child) slot.children.push(child)
      }
      arrangeSlot(slot, childId => document.entities[childId])
      node.slots.push(slot)
    }
    return node
  }

  let rootId = document.root
  if (!ownEntry(document.entities, rootId)) {
    issues.push({ code: 'root-missing', name: rootId })
    rootId = deriveRoot(document)
  }
  return { root: rootId === undefined ? null : visit(rootId, new Set()), issues }
}
