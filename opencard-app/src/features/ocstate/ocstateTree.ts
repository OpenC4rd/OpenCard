/**
 * 结构树：从根 entity 出发，entity 下面是装了东西的槽位，槽位下面是 entity；不在桌上的放进最后一组。
 * 按文档原样列出，当前面看不见的槽位也列，好让画布上点不到的东西在这里能选中；重复和环只列第一次。
 * entity 的键就是 id；槽位和分组的键带 `/` 或 `:`，不会和 id 撞。
 */
import { containedEntities, ownEntry, type OcstateDocument, type OcstateReadResult } from '../../entities/ocstate/ocstate'
import { applyOcstateOps, movable, placeOf, placesBefore, type OcstateOp } from '../../entities/ocstate/ocstateOps'
import type {
  OcNode, OcNodeCollection, OcNodeDropPlan, OcNodeDropRefusal, OcNodeKey, OcNodeMoveEvent,
} from '../../shared/ui/node/node.types'
import { slotKey } from './ocstateGeometry'

export const OFF_TABLE_KEY = ':off-table'

interface OcstateTreeText {
  offTable: string
  slotHidden: string
  /** 物体显示的名字。 */
  objectName: (key: string | undefined) => string
  contextActions: (id: string) => OcNode['contextActions']
}

export function buildOcstateTree(document: OcstateDocument, root: string | undefined, text: OcstateTreeText): OcNodeCollection {
  const items = new Map<OcNodeKey, OcNode>()
  const children = new Map<OcNodeKey, OcNodeKey[]>()
  const placed = new Set<string>()

  function visit(id: string): void {
    placed.add(id)
    const entity = document.entities[id]
    const object = ownEntry(document.objects, entity.object)
    const faces = object?.faces ?? {}
    const face = ownEntry(faces, entity.face) ?? ownEntry(faces, Object.keys(faces)[0])
    items.set(id, {
      label: text.objectName(entity.object),
      searchText: id,
      visual: face?.image ? { type: 'image', src: face.image, fit: 'contain' } : { type: 'icon', icon: 'mdiShapeOutline' },
      tail: id,
      draggable: id !== root,
      contextActions: text.contextActions(id),
    })
    const slotKeys: OcNodeKey[] = []
    // 逻辑槽位的顺序在前，文档里多写的槽位跟在后面
    const names = [...new Set([...Object.keys(object?.slots ?? {}), ...Object.keys(entity.slots ?? {})])]
    for (const name of names) {
      const ids = ownEntry(entity.slots, name)
      if (!Array.isArray(ids)) continue
      const childKeys: OcNodeKey[] = []
      for (const child of ids) {
        // 不存在的、同一槽位里写了两次的、前面已经列过的都跳过
        if (placed.has(child) || !ownEntry(document.entities, child)) continue
        childKeys.push(child)
        visit(child)
      }
      if (!childKeys.length) continue
      const key = slotKey(id, name)
      slotKeys.push(key)
      children.set(key, childKeys)
      items.set(key, {
        label: name,
        visual: { type: 'icon', icon: 'mdiSelection' },
        tone: 'muted',
        // 子项数由树自己标在图标上
        ...(!ownEntry(face?.layout, name) && { tail: text.slotHidden }),
      })
    }
    children.set(id, slotKeys)
  }

  const rootKeys: OcNodeKey[] = []
  if (root !== undefined && ownEntry(document.entities, root)) {
    rootKeys.push(root)
    visit(root)
  }
  // 不在桌上的：先列没被任何东西装着的，再列只在桌外环里的
  const contained = containedEntities(document.entities)
  const offTable: OcNodeKey[] = []
  const ids = Object.keys(document.entities)
  for (const id of [...ids.filter((id) => !contained.has(id)), ...ids]) {
    if (placed.has(id)) continue
    offTable.push(id)
    visit(id)
  }
  if (offTable.length) {
    rootKeys.push(OFF_TABLE_KEY)
    items.set(OFF_TABLE_KEY, {
      label: text.offTable,
      visual: { type: 'icon', icon: 'mdiPackageVariantClosed' },
      tone: 'muted',
    })
    children.set(OFF_TABLE_KEY, offTable)
  }
  return { rootKeys, items, children }
}

type Translate = (key: string, params?: Record<string, unknown>) => string

/** 画不出桌子时写在画布中间的原因。 */
export function emptyTableText(read: OcstateReadResult, t: Translate): string {
  if (read.ok) return t('ocstateEditor.empty')
  const { error } = read
  if (error.code === 'invalid-json') return t('ocstateEditor.invalidJson', { message: error.message })
  if (error.code === 'invalid-name') return t('ocstateEditor.invalidName', { names: error.names.join(', ') })
  return t('ocstateEditor.invalidDocument')
}

/** 在结构树里拖放会做什么：落到两个实物之间是排进那个位置，落到槽位上是放进去，落到"不在桌上"那一组是拿下桌。 */
export function planTreeDrop(
  document: OcstateDocument,
  root: string | undefined,
  { keys: dragged, targetKey, position }: OcNodeMoveEvent,
  t: Translate,
): (OcNodeDropPlan & { ops: OcstateOp[] }) | OcNodeDropRefusal | null {
  if (targetKey === null) return null
  const keys = movable(document, root, dragged)
  let label: string
  let ops: OcstateOp[]
  let landing: OcNodeDropPlan['landing']
  const isBeside = position !== 'inside' && targetKey !== root && Boolean(ownEntry(document.entities, targetKey))
  const beside = isBeside ? placeOf(document, targetKey) : null
  if (beside) {
    const ids = document.entities[beside.owner].slots![beside.slot]
    const before = ids.slice(beside.index + (position === 'after' ? 1 : 0)).find(id => !keys.includes(id))
    label = t('ocstateEditor.drop.reorder', { slot: beside.slot })
    ops = placesBefore(beside, ids, keys, before).map((to, order) => ({ type: 'move', id: keys[order], to }))
  } else if (isBeside || targetKey === OFF_TABLE_KEY) {
    label = t('ocstateEditor.drop.offTable')
    ops = keys.map(id => ({ type: 'move', id, to: null }))
    landing = { targetKey: OFF_TABLE_KEY, position: 'inside' }
  } else {
    // 只有一个槽位的东西，落到它身上就是放进那个槽位
    const [owner, named] = targetKey.split('/')
    const slots = Object.keys(ownEntry(document.objects, ownEntry(document.entities, owner)?.object)?.slots ?? {})
    const slot = named ?? (slots.length > 1 ? undefined : slots[0])
    if (!slot) return { denied: t(slots.length ? 'ocstateEditor.drop.whichSlot' : 'ocstateEditor.drop.noSlot') }
    label = t('ocstateEditor.drop.onTop', { slot })
    ops = keys.map(id => ({ type: 'move', id, to: { owner, slot } }))
    landing = { targetKey, position: 'inside' }
  }
  // 先在副本上做一遍，做不成的就说明原因
  const result = applyOcstateOps({ ...document, entities: structuredClone(document.entities) }, ops)
  return result.ok ? { label, ops, landing } : { denied: t(`ocstateEditor.errors.${result.error}`, { name: result.name ?? '' }) }
}
