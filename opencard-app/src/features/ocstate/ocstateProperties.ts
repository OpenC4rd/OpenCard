/**
 * 选中实物的属性面板：物体、当前面、旋转、位置、每个逻辑槽位里的东西。
 * 修改都换算成操作去执行，不合法时把原因显示在对应字段上。
 */
import { ownEntry, type OcstateDocument } from '../../entities/ocstate/ocstate'
import { placeOf, type OcstateOp } from '../../entities/ocstate/ocstateOps'
import type { PropertyEditorFieldDefinition, PropertyEditorInput } from '../../shared/ui/property-editor/propertyEditor.types'
import type { PlacedTable } from './ocstateGeometry'

export const OCSTATE_INPUT_KEY = 'entity'
const SLOT_FIELD_PREFIX = 'slot:'

interface OcstatePropertyContext {
  document: OcstateDocument
  table: PlacedTable
  objectName: (key: string | undefined) => string
  /** 找不到的物体可以换成哪些：引用的路径 → 显示的名字。 */
  replacements: ReadonlyMap<string, string>
  t: (key: string) => string
}

export function createOcstateEntityInput(context: OcstatePropertyContext, id: string): PropertyEditorInput | null {
  const { document, table, objectName, replacements, t } = context
  const entity = ownEntry(document.entities, id)
  if (!entity) return null
  const object = ownEntry(document.objects, entity.object)
  const faces = Object.keys(object?.faces ?? {})
  const slots = Object.keys(object?.slots ?? {})
  const candidates = Object.keys(document.entities).filter((other) => other !== id && other !== document.root)
  // 下拉里带上物体名，光看 id 认不出是什么
  const candidateLabels: Record<string, string> = { '': t('ocstateEditor.pickEntity') }
  for (const other of candidates) candidateLabels[other] = `${objectName(document.entities[other].object)} (${other})`
  const face = ownEntry(object?.faces, entity.face) ?? ownEntry(object?.faces, faces[0])
  const fixed = { unremovable: true, resettable: false } as const
  const missing = !object && entity.object !== undefined && replacements.size > 0
  const fields: Record<string, PropertyEditorFieldDefinition> = {
    object: {
      ...fixed, title: t('ocstateEditor.fields.object'), fieldType: 'string', category: 'entity', order: 0,
      ...(missing ? {
        options: ['', ...replacements.keys()],
        optionLabels: { '': t('ocstateEditor.pickObject'), ...Object.fromEntries(replacements) },
        presentation: 'select',
      } : { isReadonly: true }),
    },
    face: {
      ...fixed, title: t('ocstateEditor.fields.face'), fieldType: 'string', category: 'entity', order: 1,
      options: faces, presentation: 'select', isReadonly: faces.length < 2,
    },
    rotation: {
      ...fixed, title: t('ocstateEditor.fields.rotation'), fieldType: 'number', category: 'entity', order: 2, step: 1, suffix: '°',
    },
  }
  // 数字字段按字符串编辑
  const record: Record<string, unknown> = {
    object: missing ? '' : objectName(entity.object),
    face: entity.face ?? faces[0] ?? '',
    rotation: String(entity.rotation ?? 0),
  }
  const placed = table.nodes.get(id)
  if (placed?.parent?.slot.arrange === 'free') {
    for (const [order, axis] of (['x', 'y'] as const).entries()) {
      fields[axis] = {
        ...fixed, title: t(`ocstateEditor.fields.${axis}`), fieldType: 'number', category: 'entity', order: 3 + order,
        step: 1, suffix: 'mm',
      }
      record[axis] = String(axis === 'x' ? placed.node.cx : placed.node.cy)
    }
  }
  slots.forEach((slot, index) => {
    const key = `${SLOT_FIELD_PREFIX}${slot}`
    fields[key] = {
      ...fixed, title: slot, fieldType: 'string[]', category: 'slots', order: index,
      // 空选项打头：新加的一行先是空的，选定了才真的把东西移进来
      options: ['', ...candidates],
      optionLabels: candidateLabels,
      presentation: 'select',
      // 当前面的 layout 没写这个槽位：里面的东西还在，只是画不出来
      ...(!ownEntry(face?.layout, slot) && { tail: t('ocstateEditor.slotHidden') }),
    }
    const contents = ownEntry(entity.slots, slot)
    record[key] = Array.isArray(contents) ? contents : []
  })
  return { key: OCSTATE_INPUT_KEY, title: id, record, fields }
}

/** 槽位从 `current` 改成 `next` 要做的移动：没列出来的拿下桌，其余从头到尾依次就位。 */
function slotOps(owner: string, slot: string, current: readonly string[], next: readonly string[]): OcstateOp[] {
  const ops: OcstateOp[] = current.filter(id => !next.includes(id)).map(id => ({ type: 'move', id, to: null }))
  let list = current.filter(id => next.includes(id))
  next.forEach((id, index) => {
    if (list[index] === id) return
    ops.push({ type: 'move', id, to: { owner, slot, index } })
    list = list.filter(other => other !== id)
    list.splice(index, 0, id)
  })
  return ops
}

/** 把面板上的一次修改换成操作；槽位里同一个东西列了两次时返回它的 id。 */
export function fieldOps(document: OcstateDocument, id: string, fieldKey: string, value: unknown): OcstateOp[] | { duplicate: string } {
  const text = String(value).trim()
  const number = text === '' ? 0 : Number(text)
  if (fieldKey === 'face') return [{ type: 'face', id, face: String(value) }]
  if (fieldKey === 'rotation') return [{ type: 'rotate', id, rotation: number }]
  if (fieldKey === 'x' || fieldKey === 'y') {
    const at = placeOf(document, id)
    return at ? [{ type: 'move', id, to: { ...at, [fieldKey]: number } }] : []
  }
  const slot = fieldKey.slice(SLOT_FIELD_PREFIX.length)
  const next = Array.isArray(value) ? value.map(String).filter(Boolean) : []
  const duplicate = next.find((other, index) => next.indexOf(other) !== index)
  return duplicate ? { duplicate } : slotOps(id, slot, ownEntry(document.entities[id]?.slots, slot) ?? [], next)
}
