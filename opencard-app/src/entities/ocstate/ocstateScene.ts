/**
 * 把 ocstate 文档展开成可直接绘制的场景树：从根 entity 出发，按当前面的 layout 摆放槽位里的东西。
 * 坐标单位都是毫米；节点坐标相对所在槽位，槽位坐标相对所属节点。出问题的地方按规格兜底并记一条警告。
 */
import {
  hasOwn,
  ownEntry,
  type OcstateDocument,
  type OcstateEntity,
  type OcstateFace,
  type OcstateLayoutSlot,
  type OcstateObject,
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

export interface OcstateSceneSlot {
  name: string
  x: number
  y: number
  w: number
  h: number
  arrange: 'stack' | 'row'
  children: OcstateSceneNode[]
}

export interface OcstateSceneNode {
  id: string
  x: number
  y: number
  w: number
  h: number
  rotation: number
  image?: string
  /** object 或面缺失时画的占位框。 */
  placeholder: boolean
  slots: OcstateSceneSlot[]
}

export interface OcstateScene {
  root: OcstateSceneNode | null
  issues: OcstateIssue[]
}

/** object 缺失时占位框的边长（毫米）。 */
const PLACEHOLDER_SIZE = 20
/** stack 里每多一层的错位（毫米），最多错 12 层。 */
const STACK_OFFSET = 0.35
const STACK_OFFSET_LIMIT = 12
/** row 里相邻两个东西之间的最大间隙（毫米）。 */
const ROW_GAP = 2

const finite = (value: unknown, fallback = 0): number =>
  (typeof value === 'number' && Number.isFinite(value) ? value : fallback)

/** 槽位里每个东西相对槽位左上角的位置。 */
function arrange(slot: OcstateSceneSlot): void {
  const items = slot.children
  if (slot.arrange === 'row') {
    const total = items.reduce((sum, item) => sum + item.w, 0)
    const gap = items.length > 1 ? Math.min(ROW_GAP, (slot.w - total) / (items.length - 1)) : 0
    let x = Math.max(0, (slot.w - total - gap * (items.length - 1)) / 2)
    for (const item of items) {
      item.x = x
      item.y = (slot.h - item.h) / 2
      x += item.w + gap
    }
    return
  }
  items.forEach((item, index) => {
    const offset = Math.min(index, STACK_OFFSET_LIMIT) * STACK_OFFSET
    item.x = (slot.w - item.w) / 2 + offset
    item.y = (slot.h - item.h) / 2 - offset
  })
}

/** 不在任何槽位里、装的东西最多的 entity。 */
function deriveRoot(document: OcstateDocument): string | undefined {
  const contained = new Set<string>()
  for (const entity of Object.values(document.entities)) {
    for (const ids of Object.values(entity.slots ?? {})) if (Array.isArray(ids)) ids.forEach((id) => contained.add(id))
  }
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
    const node: OcstateSceneNode = {
      id,
      x: 0,
      y: 0,
      w: face ? finite(face.w) : PLACEHOLDER_SIZE,
      h: face ? finite(face.h) : PLACEHOLDER_SIZE,
      rotation: finite(entity.rotation),
      ...(face?.image && { image: face.image }),
      placeholder: !face,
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
      const slot: OcstateSceneSlot = {
        name,
        x: finite(rect.x),
        y: finite(rect.y),
        w: finite(rect.w),
        h: finite(rect.h),
        arrange: rect.arrange === 'row' ? 'row' : 'stack',
        children: [],
      }
      const ids = ownEntry(contents, name)
      const childIds = Array.isArray(ids) ? ids : []
      for (const childId of childIds) {
        if (!ownEntry(document.entities, childId)) {
          issues.push({ code: 'entity-missing', entity: id, name: childId })
          continue
        }
        const child = visit(childId, inside)
        if (child) slot.children.push(child)
      }
      arrange(slot)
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
