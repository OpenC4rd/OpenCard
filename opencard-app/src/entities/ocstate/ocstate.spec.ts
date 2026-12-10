// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createDefaultOcstateContent, readOcstate, type OcstateDocument } from './ocstate'
import { buildOcstateScene } from './ocstateScene'

const card = { faces: { front: { w: 63, h: 88, image: 'images/front.webp' }, back: { w: 63, h: 88, image: 'images/back.webp' } } }
const table = {
  slots: { deck: {}, row: {}, hidden: {} },
  faces: {
    top: { w: 400, h: 300, layout: { deck: { x: 10, y: 10, w: 70, h: 95 }, row: { x: 100, y: 10, w: 200, h: 95, arrange: 'row' } } },
  },
}

function doc(entities: OcstateDocument['entities'], root: string | undefined = 'table'): OcstateDocument {
  const objects = { table, card } as OcstateDocument['objects']
  return { format: 'ocstate', version: 1, ...(root !== undefined && { root }), objects, entities }
}

describe('readOcstate', () => {
  it('reads a document and tolerates missing parts', () => {
    const result = readOcstate('{"format":"ocstate","version":1}')
    expect(result).toEqual({ ok: true, document: { format: 'ocstate', version: 1, objects: {}, entities: {} } })
  })

  it('rejects broken JSON, non-object documents and bad names', () => {
    expect(readOcstate('{').ok).toBe(false)
    expect(readOcstate('[]')).toEqual({ ok: false, error: { code: 'invalid-document' } })
    const bad = readOcstate(JSON.stringify({ objects: { 'a b': { faces: { 'x.y': { w: 1, h: 1 } } } }, entities: {} }))
    expect(bad).toEqual({ ok: false, error: { code: 'invalid-name', names: ['a b', 'x.y'] } })
  })
})

describe('buildOcstateScene', () => {
  it('lays out stacks and rows in millimetres relative to their slot', () => {
    const scene = buildOcstateScene(doc({
      table: { object: 'table', slots: { deck: ['c1', 'c2'], row: ['c3', 'c4'] } },
      c1: { object: 'card', face: 'back' }, c2: { object: 'card', face: 'back', rotation: 90 },
      c3: { object: 'card', face: 'front' }, c4: { object: 'card', face: 'front' },
    }))
    expect(scene.issues).toEqual([])
    const [deck, row] = scene.root!.slots
    expect(deck.children.map(({ id, x, y }) => [id, x, y])).toEqual([['c1', 3.5, 3.5], ['c2', 3.85, 3.15]])
    expect(deck.children[1].rotation).toBe(90)
    expect(row.children.map(({ x }) => x)).toEqual([36, 101])
    expect(row.children[0].image).toBe('images/front.webp')
  })

  it('keeps off-table entities silent and hides slots the face does not lay out', () => {
    const scene = buildOcstateScene(doc({
      table: { object: 'table', slots: { hidden: ['c1'] } }, c1: { object: 'card', face: 'back' }, box: { object: 'card', face: 'back' },
    }))
    expect(scene.issues).toEqual([])
    expect(scene.root!.slots.map((slot) => slot.name)).toEqual(['deck', 'row'])
  })

  it('falls back and reports instead of stopping', () => {
    const scene = buildOcstateScene(doc({
      table: { object: 'table', slots: { deck: ['c1', 'ghost', 'c2', 'c1'], nope: ['c3'] } },
      c1: { object: 'card' }, c2: { object: 'missing' }, c3: { object: 'card', face: 'back' },
    }))
    expect(scene.issues).toEqual([
      { code: 'entity-slot-unknown', entity: 'table', name: 'nope' },
      { code: 'face-missing', entity: 'c1', name: undefined },
      { code: 'entity-missing', entity: 'table', name: 'ghost' },
      { code: 'object-missing', entity: 'c2', name: 'missing' },
      { code: 'entity-repeated', entity: 'c1' },
    ])
    const [c1, c2] = scene.root!.slots[0].children
    expect(c1.image).toBe('images/front.webp')
    expect(c2).toMatchObject({ placeholder: true, w: 20, h: 20 })
  })

  it('derives the root when it is missing and stops at cycles', () => {
    const scene = buildOcstateScene(doc({
      table: { object: 'table', slots: { deck: ['c1'] } }, c1: { object: 'table', slots: { deck: ['table'] } },
      loose: { object: 'card', face: 'back' }, top: { object: 'table', slots: { deck: ['table'] } },
    }, 'gone'))
    expect(scene.root!.id).toBe('top')
    expect(scene.issues).toEqual([{ code: 'root-missing', name: 'gone' }, { code: 'cycle', entity: 'table' }])
  })

  it('starts a new file with an empty table that has nothing to warn about', () => {
    const result = readOcstate(createDefaultOcstateContent())
    if (!result.ok) throw new Error('expected a document')
    expect(buildOcstateScene(result.document)).toEqual({
      root: { id: 'table', x: 0, y: 0, w: 600, h: 400, rotation: 0, placeholder: false, slots: [] }, issues: [],
    })
  })

  it('does not mistake prototype names for definitions', () => {
    const scene = buildOcstateScene(doc({ table: { object: 'toString', slots: { deck: ['constructor'] } } }))
    expect(scene.root).toMatchObject({ placeholder: true })
    expect(scene.issues).toEqual([{ code: 'object-missing', entity: 'table', name: 'toString' }])
  })
})
