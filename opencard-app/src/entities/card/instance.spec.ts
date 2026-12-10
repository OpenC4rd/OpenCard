// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { applyBlockOverrides, applyInstance, findInheritedSource, resolveInstance, resolveInstanceLayers } from './instance'
import type { CardBlock, CardDocument, CardInstanceRecord } from './model'

const block = { id: 'title', type: 'text-block', name: 'Title', content: 'blueprint', color: '#fff' } as unknown as CardBlock

function documentWith(root: CardBlock): CardDocument {
  const face = { children: [{ block: root, location: {} }] }
  return { faces: { front: face, back: { children: [] } }, instances: [] } as unknown as CardDocument
}

function instanceWith(data: CardInstanceRecord['data']): CardInstanceRecord {
  return { type: 'card-instance', id: 'one', name: 'One', amount: '1', data }
}

describe('instance overrides', () => {
  it('replaces overridden fields, removes unset ones and keeps the rest of the blueprint', () => {
    expect(applyBlockOverrides({ content: 'blueprint', color: '#fff', size: '1' }, { content: 'mine', color: null }))
      .toEqual({ content: 'mine', size: '1' })
  })

  it('never lets an instance override its name or field definitions', () => {
    expect(applyBlockOverrides({ name: 'Title' }, { name: 'mine', additionalFieldDefinition: {} }))
      .toEqual({ name: 'Title' })
  })

  it('projects an unset field as missing so rendering falls back to the property default', () => {
    const projected = applyInstance(documentWith(block), instanceWith({ title: { content: null } }))
    const result = projected.faces.front.children[0]!.block as unknown as Record<string, unknown>

    expect(Object.prototype.hasOwnProperty.call(result, 'content')).toBe(false)
    expect(result.color).toBe('#fff')
    expect((block as unknown as Record<string, unknown>).content).toBe('blueprint')
  })

  it('stacks every inherited card once, ancestors first and later parents on top', () => {
    const card = (id: string, data: Record<string, string | null>, parents?: string[]) => (
      { ...instanceWith({ title: data }), id, ...(parents ? { extends: parents } : {}) })
    const night = card('night', { fill: 'black', color: 'white', size: '9' })
    const red = card('red', { fill: 'red', size: null }, ['night'])
    const four = card('four', { content: '4' }, ['night', 'gone'])
    const redFour = card('red-four', {}, ['red', 'four'])
    const document = { ...documentWith(block), instances: [redFour, four, red, night] }

    expect(resolveInstanceLayers(document, redFour).map(layer => layer.id)).toEqual(['night', 'red', 'four', 'red-four'])
    expect(resolveInstance(document, redFour).data.title).toEqual({ fill: 'red', color: 'white', size: null, content: '4' })
    expect(findInheritedSource(resolveInstanceLayers(document, redFour), 'title', 'fill')?.id).toBe('red')
    expect((applyInstance(document, redFour).faces.front.children[0]!.block as unknown as Record<string, unknown>).content).toBe('4')

    night.extends = ['red-four']
    expect(resolveInstanceLayers(document, redFour).map(layer => layer.id)).toEqual(['night', 'red', 'four', 'red-four'])
  })
})
