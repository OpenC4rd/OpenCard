import { describe, expect, it } from 'vitest'
import { applyInstance } from '../../entities/card/instance'
import type { CardDocument } from '../../entities/card/model'
import { parseCardDocument, stringifyCardDocument } from '../../entities/card/storage'
import { createDefaultOpenCardContent } from '../workspace/store/editorSessionManager'
import { applyCardOperations } from './cardOperations'

const blank = parseCardDocument(JSON.parse(createDefaultOpenCardContent('Deck.ocdocument')))
const edit = (document: CardDocument, ...operations: unknown[]) => applyCardOperations(document, operations)

const design = edit(blank,
  {
    op: 'add_block', parent: 'front', type: 'simple-container-block', id: 'main', location: { anchor: 'cc' }, children: [
      { type: 'text-block', id: 'title', fields: { content: '{{parent:power}}' } },
    ],
  },
  { op: 'add_field', id: 'main', key: 'power', fieldType: 'number', value: 1 },
).document

describe('applyCardOperations', () => {
  it('builds nested blocks and keeps them through a save', () => {
    const [root] = parseCardDocument(JSON.parse(stringifyCardDocument(design))).faces.front.children

    expect(root).toMatchObject({ location: { anchor: 'cc' }, block: { id: 'main', power: '1', children: [{ block: { id: 'title' } }] } })
    expect(root!.block).not.toHaveProperty('width')
    expect(edit(design, { op: 'set_block', id: 'title', fields: { height: '5mm', overflow: 'shrink' } }).document.faces.front.children[0])
      .toMatchObject({ block: { children: [{ block: { height: '5mm', overflow: 'shrink' } }] } })
  })

  it('adds cards with overrides, and can drop an override again', () => {
    const { document, created } = edit(design, { op: 'add_card', id: 'ace', name: 'Ace', amount: 2, data: { main: { power: 9 } } })
    expect(created).toEqual([{ operation: 0, cards: [{ id: 'ace', name: 'Ace', amount: '2' }] }])
    expect(document.instances[0]).toMatchObject({ id: 'ace', name: 'Ace', amount: '2', data: { main: { power: '9' } } })

    expect(edit(document, { op: 'set_card', id: 'ace', reset: { main: ['power'] } }).document.instances[0]!.data).toEqual({})
  })

  it('writes a list of cards that can be run again', () => {
    const put = (power: number, ...more: unknown[]) => ({
      op: 'put_cards', removeOthers: true, cards: [
        { id: 'ace', name: 'Ace', extends: ['base'], data: { main: { power } } },
        { id: 'base', name: 'Base', excludeFromExport: true, data: { title: { color: '#FF0000' } } },
        ...more,
      ],
    })
    const first = edit(design, { op: 'add_card', id: 'draft', name: 'Draft' }, put(1, { id: 'old', name: 'Old' })).document
    expect(first.instances.map(card => card.id)).toEqual(['ace', 'base', 'old'])

    const again = edit(first, { op: 'set_card', id: 'ace', amount: 5, data: { title: { color: '#00FF00' } } }, put(2)).document
    expect(again.instances).toHaveLength(2)
    expect(again.instances[0]).toMatchObject({ id: 'ace', amount: '1', extends: ['base'], data: { main: { power: '2' } } })
    expect(again.instances[0]!.data.title).toBeUndefined()
    expect(() => edit(first, { op: 'put_cards', cards: [{ id: 'main', name: 'Taken' }] })).toThrow('already used')
  })

  it('multiplies groups of cards and layers their overrides', () => {
    const { document, created } = edit(design,
      { op: 'add_card', id: 'red', name: 'Red', data: { title: { color: '#FF0000' } } },
      { op: 'add_card', id: 'one', name: 'One', data: { main: { power: 1 } } },
      { op: 'add_card', id: 'two', name: 'Two', amount: 2, data: { main: { power: 2 } } },
      { op: 'combine_cards', columns: [['red'], ['one', 'two']], excludeSources: true },
    )
    const combined = document.instances.slice(3)

    expect(combined).toHaveLength(2)
    expect(created[created.length - 1]).toEqual({
      operation: 3,
      cards: [{ id: combined[0]!.id, name: 'Red One', amount: '1' }, { id: combined[1]!.id, name: 'Red Two', amount: '2' }],
    })
    expect(document.instances[0]!.excludeFromExport).toBe('true')
    expect(applyInstance(document, combined[1]!).faces.front.children[0]!.block).toMatchObject({
      power: '2', children: [{ block: { color: '#FF0000' } }],
    })
  })

  it('forgets the overrides of a removed block', () => {
    const { document } = edit(design,
      { op: 'add_card', id: 'ace', name: 'Ace', data: { title: { content: 'A' } } },
      { op: 'remove_block', id: 'title' },
    )

    expect(document.instances[0]!.data).toEqual({})
  })

  it('names the operation that failed and leaves the document alone', () => {
    const before = structuredClone(design)

    expect(() => edit(design, { op: 'add_card', name: 'A' }, { op: 'set_block', id: 'title', fields: { fontsize: '3mm' } }))
      .toThrow(/operations\[1\]: title has no field "fontsize".*fontSize.*Nothing was changed/)
    expect(() => edit(design, { op: 'set_block', id: 'title', fields: { textAlign: 'middle' } })).toThrow(/one of start, center/)
    expect(() => edit(design, { op: 'move_block', id: 'main', parent: 'main' })).toThrow(/into itself/)
    expect(design).toEqual(before)
  })
})
