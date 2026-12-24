// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createDefaultOcstateContent, readOcstate, type OcstateDocument } from './ocstate'
import { readOcobject } from './ocobject'
import { buildOcstateScene } from './ocstateScene'

const card = { faces: { front: { w: 63, h: 88, image: 'images/front.webp' }, back: { w: 63, h: 88, image: 'images/back.webp' } } }
const table = {
  slots: { deck: {}, row: {}, hidden: {} },
  faces: {
    top: { w: 400, h: 300, layout: { deck: { x: 10, y: 10, w: 70, h: 95 }, row: { x: 100, y: 10, w: 200, h: 95, arrange: 'row' } } },
  },
}
const desk = { slots: { area: {} }, faces: { top: { w: 400, h: 300, layout: { area: { x: 10, y: 10, w: 380, h: 280, arrange: 'free' } } } } }

function doc(entities: OcstateDocument['entities'], root: string | undefined = 'table'): OcstateDocument {
  const objects = { table, card, desk } as OcstateDocument['objects']
  return { format: 'ocstate', version: 1, ...(root !== undefined && { root }), objects, entities }
}

describe('readOcstate', () => {
  it('reads a document and tolerates missing parts', () => {
    const result = readOcstate('{"format":"ocstate","version":1}')
    expect(result).toEqual({ ok: true, file: { format: 'ocstate', version: 1, objects: {}, entities: {} } })
  })

  it('keeps references to object folders and evens out values it cannot use', () => {
    const result = readOcstate('{"objects":{"a":"objects/A.ocobject","b":5},"entities":{"e":null}}')
    expect(result).toMatchObject({ ok: true, file: { objects: { a: 'objects/A.ocobject', b: {} }, entities: { e: {} } } })
  })

  it('rejects broken JSON, non-object documents and bad names', () => {
    expect(readOcstate('{').ok).toBe(false)
    expect(readOcstate('[]')).toEqual({ ok: false, error: { code: 'invalid-document' } })
    const bad = readOcstate(JSON.stringify({ objects: { 'a b': { faces: { 'x.y': { w: 1, h: 1 } } } }, entities: {} }))
    expect(bad).toEqual({ ok: false, error: { code: 'invalid-name', names: ['a b', 'x.y'] } })
  })
})

describe('readOcobject', () => {
  it('reads the definition with where it came from and how many there should be', () => {
    const source = { document: 'cards.ocdocument', card: 'c1', profile: 'p1', fingerprint: 'abc' }
    expect(readOcobject(JSON.stringify({ format: 'ocobject', ...card, source, amount: 0 })))
      .toEqual({ ...card, slots: undefined, source, amount: 0 })
  })

  it('fills in what is missing and ignores what it cannot use', () => {
    // 没有卡牌的文档自己就是一个物体，不写 card
    expect(readOcobject(JSON.stringify({ ...card, source: { document: 'table.ocdocument' }, amount: -1 })))
      .toEqual({ ...card, slots: undefined, source: { document: 'table.ocdocument', profile: '', fingerprint: '' }, amount: 1 })
    expect(readOcobject(JSON.stringify({ ...card, source: 'x', amount: 1.5 }))).toEqual({ ...card, slots: undefined, amount: 1 })
  })

  it('rejects broken JSON and names ocstate cannot hold', () => {
    expect(readOcobject('{')).toBeNull()
    expect(readOcobject('[]')).toBeNull()
    expect(readOcobject('{"slots":{"a b":{}}}')).toBeNull()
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

  it('places free slots by centre and piles up whatever shares one', () => {
    const scene = buildOcstateScene(doc({
      table: { object: 'desk', slots: { area: ['c1', 'c2', 'c3', 'c4'] } },
      c1: { object: 'card', face: 'back', x: 100, y: 60 }, c2: { object: 'card', face: 'back', x: 200, y: 60 },
      c3: { object: 'card', face: 'back', x: 100, y: 60, rotation: 90 }, c4: { object: 'card', face: 'back' },
    }))
    expect(scene.issues).toEqual([])
    const [area] = scene.root!.slots
    // 没写坐标的 c4 放在正中间；c3 和 c1 同一个中心，往上错开一层
    expect(area.children.map(({ id, x, y }) => [id, x, y])).toEqual([['c1', 68.5, 16], ['c2', 168.5, 16], ['c3', 68.85, 15.65], ['c4', 158.5, 96]])
    expect(area.children.map(({ cx, cy }) => [cx, cy])).toEqual([[100, 60], [200, 60], [100, 60], [190, 140]])
    // 角标贴着横过来的 c3 的右下角
    expect(area.piles).toHaveLength(1)
    expect(area.piles[0]).toMatchObject({ count: 2 })
    expect(area.piles[0].x).toBeCloseTo(144.35)
    expect(area.piles[0].y).toBeCloseTo(91.15)
  })

  it.each([0, 30, 66, 100, 135, 200, 300])('keeps the count on the lower right corner of a card turned %i degrees', (rotation) => {
    const scene = buildOcstateScene(doc({
      table: { object: 'desk', slots: { area: ['c1', 'c2'] } },
      c1: { object: 'card', face: 'back', x: 100, y: 60 }, c2: { object: 'card', face: 'back', x: 100, y: 60, rotation },
    }))
    const [{ x, y }] = scene.root!.slots[0].piles
    // 四个角离中心都是半条对角线，外框的角更远；上面那张往右上错开 0.35
    expect(Math.hypot(x - 100.35, y - 59.65)).toBeCloseTo(Math.hypot(63, 88) / 2)
    expect(x + y).toBeGreaterThan(160)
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

  it('starts a new file with an empty table that can be filled anywhere', () => {
    const result = readOcstate(createDefaultOcstateContent())
    if (!result.ok) throw new Error('expected a document')
    const scene = buildOcstateScene(result.file as OcstateDocument)
    expect(scene.issues).toEqual([])
    expect(scene.root).toMatchObject({ id: 'table', w: 600, h: 400, placeholder: false })
    expect(scene.root!.slots).toEqual([{ name: 'area', x: 0, y: 0, w: 600, h: 400, arrange: 'free', ids: [], children: [], piles: [] }])
  })

  it('does not mistake prototype names for definitions', () => {
    const scene = buildOcstateScene(doc({ table: { object: 'toString', slots: { deck: ['constructor'] } } }))
    expect(scene.root).toMatchObject({ placeholder: true })
    expect(scene.issues).toEqual([{ code: 'object-missing', entity: 'table', name: 'toString' }])
  })
})
