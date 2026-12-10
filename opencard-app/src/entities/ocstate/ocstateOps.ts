/**
 * 修改 ocstate 的操作。每个操作先检查，不合法就拒绝并返回原因，合法才直接改文档里的 entity。
 * 由 API 保证合法，读取那边的兜底只为手改的文件准备。
 */
import { hasOwn, ownEntry, type OcstateDocument, type OcstateEntity } from './ocstate'

export type OcstateOpError =
  | 'entity-missing'
  | 'object-missing'
  | 'face-unknown'
  | 'rotation-invalid'
  | 'slot-unknown'
  | 'duplicate'
  | 'cycle'
  | 'root'

export type OcstateOpResult = { ok: true } | { ok: false; error: OcstateOpError; name?: string }

const fail = (error: OcstateOpError, name?: string): OcstateOpResult => ({ ok: false, error, ...(name !== undefined && { name }) })

/** 每个 entity 所在的 entity（同一个出现在多处时取第一处）。 */
function parents(document: OcstateDocument): Map<string, string> {
  const result = new Map<string, string>()
  for (const [id, entity] of Object.entries(document.entities)) {
    for (const ids of Object.values(entity.slots ?? {})) {
      if (Array.isArray(ids)) for (const child of ids) if (!result.has(child)) result.set(child, id)
    }
  }
  return result
}

/** `inner` 是否在 `outer` 里面（或就是它）。 */
function isInside(inner: string, outer: string, parentOf: Map<string, string>): boolean {
  const seen = new Set<string>()
  for (let current: string | undefined = inner; current !== undefined && !seen.has(current); current = parentOf.get(current)) {
    if (current === outer) return true
    seen.add(current)
  }
  return false
}

export function setFace(document: OcstateDocument, id: string, face: string): OcstateOpResult {
  const entity = ownEntry(document.entities, id)
  if (!entity) return fail('entity-missing', id)
  const object = ownEntry(document.objects, entity.object)
  if (!object) return fail('object-missing', entity.object)
  if (!ownEntry(object.faces, face)) return fail('face-unknown', face)
  entity.face = face
  return { ok: true }
}

export function setRotation(document: OcstateDocument, id: string, degrees: number): OcstateOpResult {
  const entity = ownEntry(document.entities, id)
  if (!entity) return fail('entity-missing', id)
  if (typeof degrees !== 'number' || !Number.isFinite(degrees)) return fail('rotation-invalid')
  if (degrees === 0) delete entity.rotation
  else entity.rotation = degrees
  return { ok: true }
}

function writeSlot(entity: OcstateEntity, slot: string, ids: string[]): void {
  if (ids.length) entity.slots = { ...entity.slots, [slot]: ids }
  else if (entity.slots) {
    delete entity.slots[slot]
    if (!Object.keys(entity.slots).length) delete entity.slots
  }
}

/**
 * 把 `owner` 的槽位 `slot` 设成 `ids`（顺序即摆放顺序，空字符串忽略）。
 * 新放进来的东西自动从原处拿出；原来在这里、这次没列出的东西变成不在桌上。
 */
export function setSlotContents(document: OcstateDocument, owner: string, slot: string, ids: readonly string[]): OcstateOpResult {
  const entity = ownEntry(document.entities, owner)
  if (!entity) return fail('entity-missing', owner)
  const object = ownEntry(document.objects, entity.object)
  if (!object) return fail('object-missing', entity.object)
  if (!hasOwn(object.slots ?? {}, slot)) return fail('slot-unknown', slot)
  const next = ids.filter(Boolean)
  const parentOf = parents(document)
  const seen = new Set<string>()
  for (const id of next) {
    if (seen.has(id)) return fail('duplicate', id)
    seen.add(id)
    if (!ownEntry(document.entities, id)) return fail('entity-missing', id)
    if (id === document.root) return fail('root', id)
    if (isInside(owner, id, parentOf)) return fail('cycle', id)
  }
  for (const [otherId, other] of Object.entries(document.entities)) {
    for (const [name, list] of Object.entries(other.slots ?? {})) {
      if (otherId === owner && name === slot) continue
      if (Array.isArray(list) && list.some((id) => seen.has(id))) writeSlot(other, name, list.filter((id) => !seen.has(id)))
    }
  }
  writeSlot(entity, slot, next)
  return { ok: true }
}
