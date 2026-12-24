// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { OcstateDocument } from '../../entities/ocstate/ocstate'
import { applyOcstateOps } from '../../entities/ocstate/ocstateOps'
import { buildOcstateScene } from '../../entities/ocstate/ocstateScene'
import { placeScene } from './ocstateGeometry'
import { createOcstateEntityInput, fieldOps } from './ocstateProperties'

const load = (): OcstateDocument => ({
  format: 'ocstate', version: 1, root: 'table',
  objects: {
    table: { slots: { area: {}, deck: {}, hidden: {} }, faces: { default: { w: 600, h: 400, layout: {
      area: { x: 0, y: 0, w: 600, h: 400, arrange: 'free' }, deck: { x: 500, y: 0, w: 100, h: 100 },
    } } } },
    card: { faces: { front: { w: 60, h: 90 }, back: { w: 60, h: 90 } } },
  },
  entities: {
    table: { object: 'table', slots: { area: ['a', 'lost'], deck: ['d1', 'd2', 'd3'] } },
    a: { object: 'card', face: 'back', x: 100, rotation: 15 }, lost: { object: 'gone', x: 5, y: 6 },
    d1: { object: 'card' }, d2: { object: 'card' }, d3: { object: 'card' },
  },
})

const replacements = new Map([['objects/火球.ocobject', '火球']])
function input(id: string, options = replacements) {
  const document = load()
  const table = placeScene(buildOcstateScene(document).root!)
  return createOcstateEntityInput({ document, table, objectName: key => `<${key}>`, replacements: options, t: key => key.split('.').pop()! }, id)!
}

describe('the properties of one thing on the table', () => {
  it('shows its object, face, rotation and, where it can be placed freely, its centre', () => {
    const { record, fields } = input('a')
    // y 没写，画在正中间，显示的也是正中间
    expect(record).toEqual({ object: '<card>', face: 'back', rotation: '15', x: '100', y: '200' })
    expect(fields.object).toMatchObject({ isReadonly: true })
    expect(fields.face).toMatchObject({ options: ['front', 'back'], isReadonly: false })
    expect(Object.keys(input('d1').record)).toEqual(['object', 'face', 'rotation'])
    expect(input('nobody')).toBeNull()
  })

  it('lists what is in each slot, naming the things that can be put there', () => {
    const { record, fields } = input('table')
    expect(record).toMatchObject({ 'slot:area': ['a', 'lost'], 'slot:deck': ['d1', 'd2', 'd3'], 'slot:hidden': [] })
    expect(fields['slot:deck']).toMatchObject({ options: ['', 'a', 'lost', 'd1', 'd2', 'd3'], optionLabels: { '': 'pickEntity', a: '<card> (a)' } })
    expect([fields['slot:deck']!.tail, fields['slot:hidden']!.tail]).toEqual([undefined, 'slotHidden'])
    expect(fields.face).toMatchObject({ isReadonly: true })
  })

  it('offers something else for an object that cannot be found', () => {
    const { record, fields } = input('lost')
    expect(record.object).toBe('')
    expect(fields.object).toMatchObject({
      options: ['', 'objects/火球.ocobject'], optionLabels: { '': 'pickObject', 'objects/火球.ocobject': '火球' },
    })
    expect(fields.object!.isReadonly).toBeUndefined()
    // 项目里一个物体都没有，就没什么可换的
    expect(input('lost', new Map())).toMatchObject({ record: { object: '<gone>' }, fields: { object: { isReadonly: true } } })
  })
})

describe('editing a property', () => {
  const edit = (id: string, field: string, value: unknown) => {
    const document = load()
    const ops = fieldOps(document, id, field, value)
    if ('duplicate' in ops) throw new Error('duplicate')
    expect(applyOcstateOps(document, ops)).toEqual({ ok: true })
    return document.entities
  }

  it('changes the face, the rotation and one coordinate at a time', () => {
    expect(edit('a', 'face', 'front').a.face).toBe('front')
    expect(edit('a', 'rotation', '45').a.rotation).toBe(45)
    expect('rotation' in edit('a', 'rotation', '').a).toBe(false)
    const { a, table } = edit('a', 'y', '30.5')
    expect([a.x, a.y, table.slots!.area]).toEqual([100, 30.5, ['a', 'lost']])
    expect(applyOcstateOps(load(), fieldOps(load(), 'a', 'x', 'left') as [])).toEqual({ ok: false, error: 'number-invalid' })
  })

  it.each([
    ['reordering', ['d3', 'd1', 'd2']],
    ['reversing', ['d3', 'd2', 'd1']],
    ['removing', ['d1', 'd3']],
    ['adding from another slot', ['d1', 'a', 'd2', 'd3']],
    ['a new row that is still empty', ['d1', 'd2', 'd3', '']],
    ['everything at once', ['lost', 'd3', 'd1']],
    ['emptying', []],
  ])('makes the slot hold exactly the list: %s', (_name, next) => {
    const { table } = edit('table', 'slot:deck', next)
    expect(table.slots!.deck ?? []).toEqual(next.filter(Boolean))
  })

  it('moves only what has to move, and refuses the same thing twice', () => {
    expect(fieldOps(load(), 'table', 'slot:deck', ['d1', 'd2', 'd3', 'a'])).toEqual([
      { type: 'move', id: 'a', to: { owner: 'table', slot: 'deck', index: 3 } },
    ])
    expect(fieldOps(load(), 'table', 'slot:deck', ['d1', 'd2', 'd1'])).toEqual({ duplicate: 'd1' })
    expect(fieldOps(load(), 'off', 'x', '1')).toEqual([])
  })
})
