import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { CardDocument } from '../../entities/card/model'
import { countCombinations, listCombinations } from './cdeCardCombination'
import { useCdeInstanceOps } from './useCdeInstanceOps'

const card = (id: string, parents?: string[]) => ({
  type: 'card-instance' as const, id, name: id, amount: '1', data: {}, ...(parents ? { extends: parents } : {}),
})
const column = (...names: string[]) => names.map(name => ({ id: name, name }))

describe('card combinations', () => {
  it('multiplies the filled columns in order and recognises combinations that already exist', () => {
    const columns = [column('red', 'blue'), [], column('1', '2')]
    expect(countCombinations(columns)).toBe(4)
    expect(countCombinations([column('red'), []])).toBe(0)
    // 已有的按继承关系认，和名字、继承先后无关。
    expect(listCombinations([card('renamed', ['2', 'red'])], columns)
      .map(({ cards, exists }) => `${cards.map(item => item.name).join(' ')}${exists ? '*' : ''}`))
      .toEqual(['red 1', 'red 2*', 'blue 1', 'blue 2'])
  })

  it('creates the missing cards in one change and keeps the parts out of export', () => {
    const document = { instances: [card('red'), card('1'), card('red one', ['red', '1'])] } as unknown as CardDocument
    const markDocumentChanged = vi.fn()
    const documentRevision = ref(0)
    const cardDoc = ref(document)
    const selectedCardKeys = ref<string[]>(['red'])
    const state = useCdeInstanceOps({
      cardDoc, documentRevision, blueprintCardId: '__blueprint__', selectedCardId: ref('red'), selectedCardKeys,
      translate: key => key, markDocumentChanged, refreshDocumentState: () => { documentRevision.value += 1 },
    })
    state.handleInstanceAction({ key: 'red', actionKey: 'combine', source: 'context' })
    expect(state.combinationCards.value).toEqual(column('red'))

    state.createCombinations({ columns: [column('red'), column('1', 'new')], excludeFromExport: true })
    expect(state.combinationCards.value).toBeNull()
    expect(cardDoc.value.instances.map(({ name, extends: parents, excludeFromExport }) => [name, parents, excludeFromExport]))
      .toEqual([
        ['red', undefined, 'true'], ['1', undefined, 'true'], ['red one', ['red', '1'], undefined],
        ['new', undefined, 'true'], ['red new', ['red', 'new'], undefined],
      ])
    expect(selectedCardKeys.value).toEqual([cardDoc.value.instances[4]!.id])
    expect(markDocumentChanged).toHaveBeenCalledTimes(1)
  })
})
