/**
 * 选中 entity 的属性面板：当前面、旋转、每个逻辑槽位里的东西。
 * 修改都走 ocstateOps，不合法时返回原因，由面板显示在对应字段上。
 */
import { ownEntry, type OcstateDocument } from '../../entities/ocstate/ocstate'
import { setFace, setRotation, setSlotContents, type OcstateOpResult } from '../../entities/ocstate/ocstateOps'
import type { PropertyEditorFieldDefinition, PropertyEditorInput } from '../../shared/ui/property-editor/propertyEditor.types'

export const OCSTATE_INPUT_KEY = 'entity'
const SLOT_FIELD_PREFIX = 'slot:'

type Translate = (key: string) => string

export function createOcstateEntityInput(document: OcstateDocument, id: string, t: Translate): PropertyEditorInput | null {
  const entity = ownEntry(document.entities, id)
  if (!entity) return null
  const object = ownEntry(document.objects, entity.object)
  const faces = Object.keys(object?.faces ?? {})
  const slots = Object.keys(object?.slots ?? {})
  const candidates = Object.keys(document.entities).filter((other) => other !== id && other !== document.root)
  // 下拉里带上 object 名，光看 id 认不出是什么
  const candidateLabels: Record<string, string> = { '': t('ocstateEditor.pickEntity') }
  for (const other of candidates) candidateLabels[other] = `${other} · ${document.entities[other].object ?? '?'}`
  const face = ownEntry(object?.faces, entity.face) ?? ownEntry(object?.faces, faces[0])
  const fixed = { unremovable: true, resettable: false } as const
  const fields: Record<string, PropertyEditorFieldDefinition> = {
    object: { ...fixed, title: t('ocstateEditor.fields.object'), fieldType: 'string', isReadonly: true, category: 'entity', order: 0 },
    face: {
      ...fixed, title: t('ocstateEditor.fields.face'), fieldType: 'string', category: 'entity', order: 1,
      options: faces, presentation: 'select', isReadonly: faces.length < 2,
    },
    rotation: {
      ...fixed, title: t('ocstateEditor.fields.rotation'), fieldType: 'number', category: 'entity', order: 2, step: 1, suffix: '°',
    },
  }
  const record: Record<string, unknown> = {
    object: entity.object ?? '',
    face: entity.face ?? faces[0] ?? '',
    // 数字字段按字符串编辑
    rotation: String(entity.rotation ?? 0),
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

/** 把面板上的一次修改落到文档上。 */
export function applyOcstateField(document: OcstateDocument, id: string, fieldKey: string, value: unknown): OcstateOpResult {
  if (fieldKey === 'face') return setFace(document, id, String(value))
  if (fieldKey === 'rotation') {
    const text = String(value).trim()
    return setRotation(document, id, text === '' ? 0 : Number(text))
  }
  const slot = fieldKey.slice(SLOT_FIELD_PREFIX.length)
  return setSlotContents(document, id, slot, Array.isArray(value) ? value.map(String) : [])
}
