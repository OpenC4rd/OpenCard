// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { normalizeOcstate, type OcstateDocument } from '../../entities/ocstate/ocstate'
import type { OcNodeKey, OcNodeMoveEvent } from '../../shared/ui/node/node.types'
import { slotKey } from './ocstateGeometry'
import { OFF_TABLE_KEY, buildOcstateTree, planTreeDrop } from './ocstateTree'

function load(): OcstateDocument {
  const result = normalizeOcstate({
    format: 'ocstate',
    version: 1,
    root: 'table',
    objects: {
      table: { slots: { deck: {}, hand: {} }, faces: { default: { w: 100, h: 100, layout: { deck: { x: 0, y: 0, w: 10, h: 10 } } } } },
      card: {
        slots: { badges: {} },
        faces: { front: { w: 6, h: 9, image: 'front.svg', layout: { badges: { x: 0, y: 0, w: 6, h: 2 } } }, back: { w: 6, h: 9 } },
      },
      token: { faces: { default: { w: 2, h: 2 } } },
    },
    entities: {
      table: { object: 'table', slots: { deck: ['a', 'b', 'a', 'd'], hand: ['c'] } },
      a: { object: 'card', face: 'front', slots: { badges: ['b'] } },
      b: { object: 'card', face: 'back' },
      c: { object: 'card', face: 'back' },
      d: { object: 'token' },
      loose: { object: 'card', slots: { badges: ['boxed'] } },
      boxed: { object: 'card' },
      'ring-1': { object: 'card', slots: { badges: ['ring-2'] } },
      'ring-2': { object: 'card', slots: { badges: ['ring-1'] } },
    },
  })
  if (!result.ok) throw new Error('invalid sample')
  return result.file as OcstateDocument
}

describe('buildOcstateTree', () => {
  const tree = buildOcstateTree(load(), 'table', {
    offTable: 'off', slotHidden: 'hidden', objectName: key => `name of ${key}`, contextActions: () => undefined,
  })

  it('nests slots under entities and lists each entity once', () => {
    expect(tree.rootKeys).toEqual(['table', OFF_TABLE_KEY])
    expect(tree.children.get('table')).toEqual([slotKey('table', 'deck'), slotKey('table', 'hand')])
    // a 先出现并且装着 b，所以 deck 里只剩 a 和 d；重复写的 a 也只算一次
    expect(tree.children.get(slotKey('table', 'deck'))).toEqual(['a', 'd'])
    expect(tree.children.get(slotKey('a', 'badges'))).toEqual(['b'])
    expect(tree.items.get('a')?.visual).toEqual({ type: 'image', src: 'front.svg', fit: 'contain' })
    expect(tree.items.get('b')?.visual).toEqual({ type: 'icon', icon: 'mdiShapeOutline' })
  })

  it('names each entity after its object, keeps the id findable, and lets everything but the root be dragged', () => {
    expect(tree.items.get('a')).toMatchObject({ label: 'name of card', tail: 'a', searchText: 'a', draggable: true })
    expect(tree.items.get('table')?.draggable).toBe(false)
    expect(tree.items.get(slotKey('table', 'deck'))?.draggable).toBeUndefined()
  })

  it('marks slots the current face does not show', () => {
    expect(tree.items.get(slotKey('table', 'hand'))?.tail).toBe('hidden')
    expect(tree.items.get(slotKey('table', 'deck'))?.tail).toBeUndefined()
  })

  it('collects entities off the table, including ones only reachable through a ring', () => {
    expect(tree.children.get(OFF_TABLE_KEY)).toEqual(['loose', 'ring-1'])
    expect(tree.children.get(slotKey('loose', 'badges'))).toEqual(['boxed'])
    expect(tree.children.get(slotKey('ring-1', 'badges'))).toEqual(['ring-2'])
    expect(tree.children.get('ring-2')).toEqual([])
  })
})

describe('planTreeDrop', () => {
  const document = load()
  document.entities.table.slots = { deck: ['a', 'd'], hand: ['c'] }
  const drop = (keys: OcNodeKey[], targetKey: OcNodeKey | null, position: OcNodeMoveEvent['position'] = 'inside') =>
    planTreeDrop(document, 'table', { keys, targetKey, position }, (key, params) => [key.split('.').pop(), ...Object.values(params ?? {})].join(' '))

  it('puts things before or after another one, in tree order whatever order they were picked in', () => {
    expect(drop(['c'], 'a', 'before')).toEqual({
      label: 'reorder deck', ops: [{ type: 'move', id: 'c', to: { owner: 'table', slot: 'deck', index: 0 } }], landing: undefined,
    })
    expect(drop(['c'], 'd', 'after')).toMatchObject({ ops: [{ id: 'c', to: { owner: 'table', slot: 'deck' } }] })
    expect(drop(['loose', 'c'], 'd', 'before')).toMatchObject({
      ops: [{ id: 'c', to: { index: 1 } }, { id: 'loose', to: { index: 2 } }],
    })
    // b 装在 a 里，跟着 a 走
    expect(drop(['b', 'a'], 'c', 'after')).toMatchObject({ ops: [{ id: 'a' }] })
  })

  it('puts things into a slot, or into the only slot something has', () => {
    expect(drop(['c'], slotKey('table', 'deck'))).toMatchObject({ label: 'onTop deck', ops: [{ to: { owner: 'table', slot: 'deck' } }] })
    expect(drop(['c'], 'a')).toMatchObject({ label: 'onTop badges', landing: { targetKey: 'a', position: 'inside' } })
    expect(drop(['c'], 'table')).toEqual({ denied: 'whichSlot' })
    expect(drop(['c'], 'd')).toEqual({ denied: 'noSlot' })
  })

  it('takes things off the table and says why something cannot be done', () => {
    const offTable = { label: 'offTable', ops: [{ type: 'move', id: 'c', to: null }], landing: { targetKey: OFF_TABLE_KEY, position: 'inside' } }
    expect(drop(['c'], OFF_TABLE_KEY)).toEqual(offTable)
    expect(drop(['c'], 'loose', 'before')).toEqual(offTable)
    expect(drop(['a'], 'b')).toEqual({ denied: 'cycle a' })
    expect(drop(['c'], null)).toBeNull()
  })

  it('leaves the document alone while working out what would happen', () => {
    const before = JSON.stringify(document)
    drop(['c'], 'a', 'before')
    expect(JSON.stringify(document)).toBe(before)
  })
})
