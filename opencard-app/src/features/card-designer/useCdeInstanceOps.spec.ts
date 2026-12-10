import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { CardDocument } from '../../entities/card/model'
import { normalizeNodeTail } from '../../shared/ui/node/node.types'
import { useCdeInstanceOps } from './useCdeInstanceOps'

const translate = (messageKey: string) => messageKey

describe('useCdeInstanceOps tree actions', () => {
  it('duplicates and deletes the complete selected instance set', () => {
    const document: CardDocument = {
      type: 'card-document',
      id: 'document',
      version: '1.0.0',
      width: '540',
      height: '850',
      faces: {
        front: { type: 'card-face', id: 'front', background: '#FFFFFF', children: [] },
        back: { type: 'card-face', id: 'back', background: '#FFFFFF', children: [] },
      },
      instances: [
        { type: 'card-instance', id: 'one', name: 'One', amount: '1', data: {} },
        { type: 'card-instance', id: 'two', name: 'Two', amount: '1', data: {} },
      ],
      dataTable: { blocks: {}, exportInstanceIds: ['one', 'two'] },
    }
    const selectedCardId = ref('one')
    const selectedCardKeys = ref(['one', 'two'])
    const state = useCdeInstanceOps({
      cardDoc: ref(document),
      documentRevision: ref(0),
      blueprintCardId: '__blueprint__',
      selectedCardId,
      selectedCardKeys,
      translate,
      refreshDocumentState: vi.fn(),
      markDocumentChanged: vi.fn(),
    })

    state.handleInstanceAction({
      key: 'one', actionKey: 'duplicate-instance', source: 'context',
    })
    expect(document.instances).toHaveLength(4)
    expect(selectedCardKeys.value).toHaveLength(2)
    state.handleInstanceAction({
      key: selectedCardKeys.value[0]!, actionKey: 'delete-instance', source: 'context',
    })
    expect(document.instances).toHaveLength(2)
    expect(document.dataTable?.exportInstanceIds).toEqual(['one', 'two'])
  })

  it('keeps explicit data-table export selection aligned with Instance lifecycle', () => {
    const document: CardDocument = {
      type: 'card-document',

      id: 'document',
      version: '1.0.0',
      width: '540',
      height: '850',
      faces: {
        front: { type: 'card-face', id: 'front', background: '#FFFFFF', children: [] },
        back: { type: 'card-face', id: 'back', background: '#FFFFFF', children: [] },
      },
      instances: [{ type: 'card-instance', id: 'one', name: 'One', amount: '1', data: {} }],
      dataTable: { blocks: {}, exportInstanceIds: [] },
    }
    const state = useCdeInstanceOps({
      cardDoc: ref(document),
      documentRevision: ref(0),
      blueprintCardId: '__blueprint__',
      selectedCardId: ref('__blueprint__'),
      selectedCardKeys: ref(['__blueprint__']),
      translate,
      refreshDocumentState: vi.fn(),
      markDocumentChanged: vi.fn(),
    })

    state.createInstance()
    const createdId = document.instances[document.instances.length - 1]!.id
    expect(document.dataTable?.exportInstanceIds).toContain(createdId)
    state.duplicateInstance('one')
    const duplicatedId = document.instances[1]!.id
    expect(document.dataTable?.exportInstanceIds).toContain(duplicatedId)
    state.deleteInstance(duplicatedId)
    expect(document.dataTable?.exportInstanceIds).not.toContain(duplicatedId)
  })

  it('edits inheritance from the tree: drop on a card, reorder inside it, remove, and drop links of deleted cards', () => {
    const card = (id: string) => ({ type: 'card-instance' as const, id, name: id, amount: '1', data: {} })
    const document = {
      type: 'card-document', id: 'document', version: '1.0.0', width: '540', height: '850', faces: {},
      instances: [card('red'), card('four'), card('red4')],
    } as unknown as CardDocument
    const selectedCardId = ref<string | null>('red')
    const selectedCardKeys = ref(['red', 'four'])
    const documentRevision = ref(0)
    const cardDoc = ref(document)
    const state = useCdeInstanceOps({
      cardDoc, documentRevision, blueprintCardId: '__blueprint__', selectedCardId, selectedCardKeys, translate,
      refreshDocumentState: () => { documentRevision.value += 1 }, markDocumentChanged: vi.fn(),
    })
    const parents = (id: string) => cardDoc.value.instances.find(instance => instance.id === id)?.extends
    const rows = (id: string) => state.instanceTreeData.value.children.get(id) ?? []

    state.handleInstanceMove({ key: 'red', targetKey: 'red4', position: 'inside' })
    expect(parents('red4')).toEqual(['red', 'four'])
    expect(state.instanceTreeExpandedKeys.value).toContain('red4')
    expect(rows('red4').map(key => state.instanceTreeData.value.items.get(key)?.label)).toEqual(['red', 'four'])
    expect(state.dependentCount.value).toBe(1)

    // 会绕成一圈的不能继承。
    state.handleInstanceMove({ key: 'red4', targetKey: 'red', position: 'inside' })
    expect(parents('red')).toBeUndefined()

    state.handleInstanceMove({ key: rows('red4')[0]!, targetKey: rows('red4')[1]!, position: 'inside' })
    expect(parents('red4')).toEqual(['four', 'red'])

    state.handleInstanceSelection({ triggerKey: rows('red4')[0]!, selectedKeys: [rows('red4')[0]!] })
    expect(selectedCardKeys.value).toEqual(['four'])

    state.handleInstanceAction({ key: rows('red4')[0]!, actionKey: 'stop-inheriting', source: 'inline' })
    expect(parents('red4')).toEqual(['red'])
    state.handleInstanceAction({ key: 'red', actionKey: 'delete-instance', source: 'inline' })
    expect(parents('red4')).toBeUndefined()
  })

  it('creates one card inheriting the whole selection, named after it', () => {
    const card = (id: string) => ({ type: 'card-instance' as const, id, name: id, amount: '1', data: {} })
    const document = { instances: [card('红'), card('4')] } as unknown as CardDocument
    const selectedCardKeys = ref(['4', '红'])
    const state = useCdeInstanceOps({
      cardDoc: ref(document), documentRevision: ref(0), blueprintCardId: '__blueprint__',
      selectedCardId: ref('4'), selectedCardKeys, translate, refreshDocumentState: vi.fn(), markDocumentChanged: vi.fn(),
    })
    state.handleInstanceAction({ key: '4', actionKey: 'create-inheriting', source: 'context' })
    expect(document.instances[2]).toMatchObject({ name: '红 4', extends: ['红', '4'] })
  })

  it('toggles export from the row like block visibility, without touching the selection', () => {
    const card = (id: string) => ({ type: 'card-instance' as const, id, name: id, amount: '1', data: {} })
    const cardDoc = ref({ instances: [card('red'), card('four'), card('red4')] } as unknown as CardDocument)
    const documentRevision = ref(0)
    const selectedCardKeys = ref(['red', 'four'])
    const state = useCdeInstanceOps({
      cardDoc, documentRevision, blueprintCardId: '__blueprint__', selectedCardId: ref('red'), selectedCardKeys, translate,
      refreshDocumentState: () => { documentRevision.value += 1 }, markDocumentChanged: vi.fn(),
    })
    const excluded = () => cardDoc.value.instances.filter(instance => instance.excludeFromExport === 'true').map(instance => instance.id)
    const action = (id: string) => normalizeNodeTail(state.instanceTreeData.value.items.get(id)?.tail)[0]

    expect(action('red4')).toMatchObject({ icon: 'mdiPrinter', title: 'cardDesigner.inheritance.excludeFromExport' })
    state.handleInstanceAction({ key: 'red4', actionKey: 'toggle-export', source: 'inline' })
    expect(excluded()).toEqual(['red4'])
    expect(action('red4')).toMatchObject({ icon: 'mdiPrinterOffOutline', title: 'cardDesigner.inheritance.includeInExport' })

    // 点选中的几张里的一张，几张一起改。
    state.handleInstanceAction({ key: 'four', actionKey: 'toggle-export', source: 'inline' })
    expect(excluded()).toEqual(['red', 'four', 'red4'])
    expect(selectedCardKeys.value).toEqual(['red', 'four'])
  })

  it('selects the nearest remaining card after deleting', () => {
    const card = (id: string) => ({ type: 'card-instance' as const, id, name: id, amount: '1', data: {} })
    const cardDoc = ref({ instances: ['a', 'b', 'c', 'd', 'e'].map(card) } as unknown as CardDocument)
    const documentRevision = ref(0)
    const selectedCardKeys = ref<string[]>(['a', 'c'])
    const state = useCdeInstanceOps({
      cardDoc, documentRevision, blueprintCardId: '__blueprint__', selectedCardId: ref('a'), selectedCardKeys, translate,
      refreshDocumentState: () => { documentRevision.value += 1 }, markDocumentChanged: vi.fn(),
    })
    state.deleteInstance('a')
    expect(selectedCardKeys.value).toEqual(['d'])
    state.handleInstanceAction({ key: 'e', actionKey: 'delete-instance', source: 'inline' })
    expect(selectedCardKeys.value).toEqual(['d'])
    // 在数据表里删没选中的牌，选中的不变。
    state.deleteInstance('b')
    expect(selectedCardKeys.value).toEqual(['d'])
    state.deleteInstance('d')
    expect(selectedCardKeys.value).toEqual(['__blueprint__'])
  })
})
