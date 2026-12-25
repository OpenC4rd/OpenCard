/**
 * 对牌桌的全部改动：新建、移动、换面、旋转、绑定、删除。每次改动是一条能存下来的数据，编辑、撤销、事件记录和联机共用这一套。
 * 每条先检查，不合法就拒绝并说明原因，合法才直接改文档里的 entity。读取那边的兜底只为手改的文件准备。
 */
import { containedEntities, hasOwn, isOcstateName, ownEntry, type OcstateDocument, type OcstateEntity } from './ocstate'

/** 放到哪里。 */
export interface OcstatePlace {
  owner: string
  slot: string
  /** 拿出自己之后排在第几个（从 0 数，越往后越靠上）；不给就放到最上面。 */
  index?: number
  /** 中心点坐标，只给自由摆放的槽位；同一个槽位里挪动时不给就保持原样。 */
  x?: number
  y?: number
}

export type OcstateOp =
  | { type: 'create'; id: string; object: string; face?: string; rotation?: number; to: OcstatePlace }
  /** `to` 为 null 是拿下桌。 */
  | { type: 'move'; id: string; to: OcstatePlace | null }
  | { type: 'face'; id: string; face: string }
  | { type: 'rotate'; id: string; rotation: number }
  /** 换主人；`null` 是没有主人。联机时谁能绑定由主机检查。 */
  | { type: 'bind'; id: string; player: string | null }
  /** 里面装着的东西留下，变成不在桌上。 */
  | { type: 'delete'; id: string }

/** 结果要由牌桌主机随机的两种：洗牌要给整摞的 id。主机把它们展开成上面那些操作再发回来，这里执行不了。 */
export type OcstateRandomOp = { type: 'shuffle' | 'roll'; ids: string[] }
/** 能对牌桌提出的全部要求。 */
export type OcstateAct = OcstateOp | OcstateRandomOp
const OP_TYPES: readonly string[] = ['create', 'move', 'face', 'rotate', 'bind', 'delete'] satisfies OcstateOp['type'][]
/** 只看种类；联机收到的消息里可能有这个版本还不认识的。 */
export const isOcstateOp = (op: OcstateAct): op is OcstateOp => OP_TYPES.includes(op.type)

export type OcstateOpError =
  | 'entity-missing'
  | 'entity-exists'
  | 'object-missing'
  | 'face-unknown'
  | 'name-invalid'
  | 'number-invalid'
  | 'slot-unknown'
  | 'cycle'
  | 'root'
  | 'op-unknown'

export type OcstateOpFailure = { ok: false; error: OcstateOpError; name?: string }
export type OcstateOpResult = { ok: true } | OcstateOpFailure

const fail = (error: OcstateOpError, name?: string): OcstateOpResult => ({ ok: false, error, ...(name !== undefined && { name }) })

/** `inner` 是否在 `outer` 里面（或就是它）。 */
function isInside(document: OcstateDocument, inner: string, outer: string): boolean {
  const pending = [outer]
  const seen = new Set<string>()
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    if (id === inner) return true
    if (seen.has(id)) continue
    seen.add(id)
    for (const ids of Object.values(ownEntry(document.entities, id)?.slots ?? {})) if (Array.isArray(ids)) pending.push(...ids)
  }
  return false
}

function writeSlot(entity: OcstateEntity, slot: string, ids: string[]): void {
  if (ids.length) entity.slots = { ...entity.slots, [slot]: ids }
  else if (entity.slots) {
    delete entity.slots[slot]
    if (!Object.keys(entity.slots).length) delete entity.slots
  }
}

/** 从所有槽位里拿出来；返回它原来是否就在 `to` 指的槽位里。 */
function takeOut(document: OcstateDocument, id: string, to: OcstatePlace | null): boolean {
  let wasThere = false
  for (const [owner, entity] of Object.entries(document.entities)) {
    for (const [slot, ids] of Object.entries(entity.slots ?? {})) {
      if (!Array.isArray(ids) || !ids.includes(id)) continue
      wasThere ||= owner === to?.owner && slot === to.slot
      writeSlot(entity, slot, ids.filter(other => other !== id))
    }
  }
  return wasThere
}

/** 只看要去的地方行不行；被放的东西自己的定义丢了也照样能挪。 */
function checkPlace(document: OcstateDocument, id: string, to: OcstatePlace): OcstateOpResult {
  const owner = ownEntry(document.entities, to.owner)
  if (!owner) return fail('entity-missing', to.owner)
  const object = ownEntry(document.objects, owner.object)
  if (!object) return fail('object-missing', owner.object)
  if (!hasOwn(object.slots ?? {}, to.slot)) return fail('slot-unknown', to.slot)
  const { index = 0, x = 0, y = 0 } = to
  if (!Number.isInteger(index) || index < 0 || !Number.isFinite(x) || !Number.isFinite(y)) return fail('number-invalid')
  return isInside(document, to.owner, id) ? fail('cycle', id) : { ok: true }
}

/** 现在在哪个槽位、排第几个；不在桌上时返回 null。 */
export function placeOf(document: OcstateDocument, id: string): { owner: string; slot: string; index: number } | null {
  for (const [owner, entity] of Object.entries(document.entities)) {
    for (const [slot, ids] of Object.entries(entity.slots ?? {})) {
      const index = Array.isArray(ids) ? ids.indexOf(id) : -1
      if (index >= 0) return { owner, slot, index }
    }
  }
  return null
}

/**
 * 把 `ids` 依次放进一个槽位，插在 `before` 前面（没有就放到最上面）；`current` 是槽位现在的内容。
 * 逐条执行时还没轮到的同伴仍占着位置，所以每一条的序号都按前几条做完之后的样子算。
 */
export function placesBefore(
  { owner, slot }: Pick<OcstatePlace, 'owner' | 'slot'>,
  current: readonly string[],
  ids: readonly string[],
  before: string | undefined,
): OcstatePlace[] {
  let rest = [...current]
  return ids.map((id) => {
    if (before === undefined) return { owner, slot }
    rest = rest.filter(other => other !== id)
    const index = rest.indexOf(before)
    rest.splice(index, 0, id)
    return { owner, slot, index }
  })
}

/** `ids` 里真正要动的，从下到上，不在桌上的排在后面：`root` 不能动，装在另一个要动的东西里的跟着它走。 */
export function movable(document: OcstateDocument, root: string | undefined, ids: Iterable<string>): string[] {
  const chosen = new Set(ids)
  const found: string[] = []
  const seen = new Set<string>()
  const visit = (id: string, carried: boolean): void => {
    const entity = ownEntry(document.entities, id)
    if (!entity || seen.has(id)) return
    seen.add(id)
    const moves = chosen.has(id) && id !== root
    if (moves && !carried) found.push(id)
    for (const inner of Object.values(entity.slots ?? {})) if (Array.isArray(inner)) inner.forEach(child => visit(child, carried || moves))
  }
  const contained = containedEntities(document.entities)
  const all = Object.keys(document.entities)
  for (const id of [...(root === undefined ? [] : [root]), ...all.filter(id => !contained.has(id)), ...all]) visit(id, false)
  return found
}

function place(document: OcstateDocument, id: string, to: OcstatePlace | null): void {
  const entity = document.entities[id]
  const stays = takeOut(document, id, to)
  if (!stays) {
    delete entity.x
    delete entity.y
  }
  if (!to) return
  if (to.x !== undefined) entity.x = to.x
  if (to.y !== undefined) entity.y = to.y
  const owner = document.entities[to.owner]
  const ids = ownEntry(owner.slots, to.slot)
  const next = Array.isArray(ids) ? [...ids] : []
  next.splice(to.index ?? next.length, 0, id)
  writeSlot(owner, to.slot, next)
}

export function applyOcstateOp(document: OcstateDocument, op: OcstateAct): OcstateOpResult {
  if (!isOcstateOp(op)) return fail('op-unknown')
  const { id } = op
  if (op.type === 'create') {
    if (!isOcstateName(id)) return fail('name-invalid', id)
    if (hasOwn(document.entities, id)) return fail('entity-exists', id)
    const object = ownEntry(document.objects, op.object)
    if (!object) return fail('object-missing', op.object)
    const face = op.face ?? Object.keys(object.faces ?? {})[0]
    if (face !== undefined && !ownEntry(object.faces, face)) return fail('face-unknown', face)
    const allowed = checkPlace(document, id, op.to)
    if (!allowed.ok) return allowed
    document.entities[id] = { object: op.object, ...(face !== undefined && { face }), ...(op.rotation && { rotation: op.rotation }) }
    place(document, id, op.to)
    return { ok: true }
  }
  const entity = ownEntry(document.entities, id)
  if (!entity) return fail('entity-missing', id)
  if (op.type === 'face') {
    const object = ownEntry(document.objects, entity.object)
    if (!object) return fail('object-missing', entity.object)
    if (!ownEntry(object.faces, op.face)) return fail('face-unknown', op.face)
    entity.face = op.face
    return { ok: true }
  }
  if (op.type === 'rotate') {
    if (!Number.isFinite(op.rotation)) return fail('number-invalid')
    if (op.rotation === 0) delete entity.rotation
    else entity.rotation = op.rotation
    return { ok: true }
  }
  if (op.type === 'bind') {
    if (op.player === null) delete entity.player
    else entity.player = op.player
    return { ok: true }
  }
  if (id === document.root) return fail('root', id)
  if (op.type === 'move') {
    const allowed = op.to ? checkPlace(document, id, op.to) : { ok: true as const }
    if (allowed.ok) place(document, id, op.to)
    return allowed
  }
  takeOut(document, id, null)
  delete document.entities[id]
  return { ok: true }
}

/** 依次执行，遇到第一条不合法的就停下并返回原因；前面的已经改过了，调用方要丢掉整份文档。 */
export function applyOcstateOps(document: OcstateDocument, ops: readonly OcstateAct[]): OcstateOpResult {
  for (const op of ops) {
    const result = applyOcstateOp(document, op)
    if (!result.ok) return result
  }
  return { ok: true }
}
