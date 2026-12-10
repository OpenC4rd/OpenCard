import { describe, expect, it } from 'vitest'
import { readOcstate, type OcstateDocument } from '../../entities/ocstate/ocstate'
import { OFF_TABLE_KEY, buildOcstateTree, slotTreeKey } from './ocstateTree'

const text = { offTable: 'off', slotHidden: 'hidden' }

function load(value: unknown): OcstateDocument {
  const result = readOcstate(JSON.stringify(value))
  if (!result.ok) throw new Error('invalid sample')
  return result.document
}

const document = load({
  format: 'ocstate',
  version: 1,
  root: 'table',
  objects: {
    table: { slots: { deck: {}, hand: {} }, faces: { default: { w: 100, h: 100, layout: { deck: { x: 0, y: 0, w: 10, h: 10 } } } } },
    card: {
      slots: { badges: {} },
      faces: { front: { w: 6, h: 9, image: 'front.svg', layout: { badges: { x: 0, y: 0, w: 6, h: 2 } } }, back: { w: 6, h: 9 } },
    },
  },
  entities: {
    table: { object: 'table', slots: { deck: ['a', 'b', 'a'], hand: ['c'] } },
    a: { object: 'card', face: 'front', slots: { badges: ['b'] } },
    b: { object: 'card', face: 'back' },
    c: { object: 'card', face: 'back' },
    loose: { object: 'card', slots: { badges: ['boxed'] } },
    boxed: { object: 'card' },
    'ring-1': { object: 'card', slots: { badges: ['ring-2'] } },
    'ring-2': { object: 'card', slots: { badges: ['ring-1'] } },
  },
})

describe('buildOcstateTree', () => {
  const tree = buildOcstateTree(document, 'table', text, (path) => `src:${path}`)

  it('nests slots under entities and lists each entity once', () => {
    expect(tree.rootKeys).toEqual(['table', OFF_TABLE_KEY])
    expect(tree.children.get('table')).toEqual([slotTreeKey('table', 'deck'), slotTreeKey('table', 'hand')])
    // a 先出现并且装着 b，所以 deck 里只剩 a；重复写的 a 也只算一次
    expect(tree.children.get(slotTreeKey('table', 'deck'))).toEqual(['a'])
    expect(tree.children.get(slotTreeKey('a', 'badges'))).toEqual(['b'])
    expect(tree.items.get('a')?.visual).toEqual({ type: 'image', src: 'src:front.svg', fit: 'contain' })
    expect(tree.items.get('b')?.visual).toEqual({ type: 'icon', icon: 'mdiShapeOutline' })
  })

  it('marks slots the current face does not show', () => {
    expect(tree.items.get(slotTreeKey('table', 'hand'))?.tail).toBe('hidden')
    expect(tree.items.get(slotTreeKey('table', 'deck'))?.tail).toBeUndefined()
  })

  it('collects entities off the table, including ones only reachable through a ring', () => {
    expect(tree.children.get(OFF_TABLE_KEY)).toEqual(['loose', 'ring-1'])
    expect(tree.children.get(slotTreeKey('loose', 'badges'))).toEqual(['boxed'])
    expect(tree.children.get(slotTreeKey('ring-1', 'badges'))).toEqual(['ring-2'])
    expect(tree.children.get('ring-2')).toEqual([])
  })
})
