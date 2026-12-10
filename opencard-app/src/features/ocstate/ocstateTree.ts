/**
 * 结构树：从根 entity 出发，entity 下面是装了东西的槽位，槽位下面是 entity；不在桌上的放进最后一组。
 * 按文档原样列出，当前面看不见的槽位也列，好让画布上点不到的东西在这里能选中；重复和环只列第一次。
 * entity 的键就是 id；槽位和分组的键带 `/` 或 `:`，不会和 id 撞。
 */
import { ownEntry, type OcstateDocument } from '../../entities/ocstate/ocstate'
import type { OcNode, OcNodeCollection, OcNodeKey } from '../../shared/ui/node/node.types'

export const OFF_TABLE_KEY = ':off-table'
export const slotTreeKey = (owner: string, slot: string): string => `${owner}/${slot}`

interface OcstateTreeText {
  offTable: string
  slotHidden: string
}

export function buildOcstateTree(
  document: OcstateDocument,
  root: string | undefined,
  text: OcstateTreeText,
  resolveImage: (path: string) => string,
): OcNodeCollection {
  const items = new Map<OcNodeKey, OcNode>()
  const children = new Map<OcNodeKey, OcNodeKey[]>()
  const placed = new Set<string>()

  function visit(id: string): void {
    placed.add(id)
    const entity = document.entities[id]
    const object = ownEntry(document.objects, entity.object)
    const faces = object?.faces ?? {}
    const face = ownEntry(faces, entity.face) ?? ownEntry(faces, Object.keys(faces)[0])
    const src = face?.image ? resolveImage(face.image) : ''
    items.set(id, {
      label: id,
      visual: src ? { type: 'image', src, fit: 'contain' } : { type: 'icon', icon: 'mdiShapeOutline' },
      tail: String(entity.object ?? ''),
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
      const key = slotTreeKey(id, name)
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
  const contained = new Set<string>()
  for (const entity of Object.values(document.entities)) {
    for (const ids of Object.values(entity.slots ?? {})) if (Array.isArray(ids)) ids.forEach((id) => contained.add(id))
  }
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
