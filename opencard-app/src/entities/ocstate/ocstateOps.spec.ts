// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { normalizeOcstate, type OcstateDocument } from './ocstate'
import { applyOcstateOps, movable, placeOf, placesBefore, type OcstateOp } from './ocstateOps'

function load(): { raw: Record<string, any>; document: OcstateDocument } {
  const raw = {
    format: 'ocstate', version: 1, root: 'table', note: 'kept',
    objects: {
      table: { slots: { deck: {}, discard: {}, area: {} }, faces: { default: { w: 100, h: 100 } } },
      box: { slots: { inside: {} }, faces: { default: { w: 20, h: 20 } } },
      card: { faces: { front: { w: 6, h: 9 }, back: { w: 6, h: 9 } } },
    },
    entities: {
      table: { object: 'table', slots: { deck: ['c1', 'c2'], discard: ['b1'], area: ['f1', 'f2'] } },
      b1: { object: 'box', slots: { inside: ['c3'] }, extra: 1 },
      c1: { object: 'card', face: 'back' }, c2: { object: 'card', face: 'back' }, c3: { object: 'card', face: 'front' },
      f1: { object: 'card', face: 'back', x: 10, y: 20 }, f2: { object: 'lost', x: 30, y: 40 },
    },
  }
  const result = normalizeOcstate(raw)
  if (!result.ok) throw new Error('fixture')
  return { raw, document: result.file as OcstateDocument }
}

const run = (...ops: OcstateOp[]) => {
  const { raw, document } = load()
  return { result: applyOcstateOps(document, ops), entities: raw.entities, raw }
}
const slots = (entities: Record<string, any>) => entities.table.slots

describe('ocstate operations', () => {
  it('creates an entity showing a face it names, on top of what is already there', () => {
    const { result, entities } = run(
      { type: 'create', id: 'n1', object: 'card', to: { owner: 'table', slot: 'area', x: 5, y: 6 } },
      { type: 'create', id: 'n2', object: 'card', face: 'back', rotation: 90, to: { owner: 'table', slot: 'deck', index: 0 } },
    )
    expect(result).toEqual({ ok: true })
    expect(entities.n1).toEqual({ object: 'card', face: 'front', x: 5, y: 6 })
    expect(entities.n2).toEqual({ object: 'card', face: 'back', rotation: 90 })
    expect(slots(entities)).toMatchObject({ area: ['f1', 'f2', 'n1'], deck: ['n2', 'c1', 'c2'] })
  })

  it('moves one entity without touching what others put in the same slot', () => {
    // 两个人同时往弃牌堆放牌：先后执行，两张都在
    const { entities } = run(
      { type: 'move', id: 'c1', to: { owner: 'table', slot: 'discard' } },
      { type: 'move', id: 'c3', to: { owner: 'table', slot: 'discard' } },
    )
    expect(slots(entities)).toEqual({ deck: ['c2'], discard: ['b1', 'c1', 'c3'], area: ['f1', 'f2'] })
    expect('slots' in entities.b1).toBe(false)
  })

  it('keeps coordinates while reordering in place and drops them when the slot changes', () => {
    expect(run({ type: 'move', id: 'f1', to: { owner: 'table', slot: 'area' } }).entities).toMatchObject({
      f1: { x: 10, y: 20 }, table: { slots: { area: ['f2', 'f1'] } },
    })
    expect(run({ type: 'move', id: 'f1', to: { owner: 'table', slot: 'area', index: 0, x: 11, y: 21 } }).entities).toMatchObject({
      f1: { x: 11, y: 21 }, table: { slots: { area: ['f1', 'f2'] } },
    })
    expect(run({ type: 'move', id: 'f1', to: { owner: 'table', slot: 'deck' } }).entities.f1).toEqual({ object: 'card', face: 'back' })
    expect(run({ type: 'move', id: 'f1', to: null }).entities).toMatchObject({ f1: { object: 'card' }, table: { slots: { area: ['f2'] } } })
  })

  it('still moves, turns and deletes an entity whose definition is gone', () => {
    const { result, entities } = run({ type: 'rotate', id: 'f2', rotation: 90 }, { type: 'move', id: 'f2', to: { owner: 'table', slot: 'deck' } })
    expect(result).toEqual({ ok: true })
    expect(entities.f2).toEqual({ object: 'lost', rotation: 90 })
    expect(run({ type: 'delete', id: 'f2' }).entities.f2).toBeUndefined()
  })

  it('changes face and rotation, dropping the default rotation', () => {
    expect(run({ type: 'face', id: 'c1', face: 'front' }, { type: 'rotate', id: 'c1', rotation: 90 }).entities.c1)
      .toEqual({ object: 'card', face: 'front', rotation: 90 })
    expect('rotation' in run({ type: 'rotate', id: 'c1', rotation: 90 }, { type: 'rotate', id: 'c1', rotation: 0 }).entities.c1).toBe(false)
  })

  it('works out positions for a group whose members are still in the way of each other', () => {
    const slot = { owner: 'table', slot: 'deck' }
    const arrange = (current: string[], ids: string[], before?: string) => {
      const { document } = load()
      for (const id of new Set([...current, ...ids])) document.entities[id] ??= { object: 'card' }
      document.entities.table.slots = { deck: current }
      const places = placesBefore(slot, current, ids, before)
      expect(applyOcstateOps(document, ids.map((id, order) => ({ type: 'move', id, to: places[order] })))).toEqual({ ok: true })
      return document.entities.table.slots.deck.join('')
    }
    expect(arrange(['a', 'b', 'c', 'd'], ['a', 'b'], 'd')).toBe('cabd')
    expect(arrange(['a', 'b', 'c', 'd'], ['a', 'd'], 'c')).toBe('badc')
    expect(arrange(['a', 'b', 'c', 'd'], ['c', 'd'], 'a')).toBe('cdab')
    expect(arrange(['a', 'b', 'c', 'd'], ['a', 'b'])).toBe('cdab')
    expect(arrange(['a', 'b'], ['x', 'y'], 'b')).toBe('axyb')
    expect(placeOf(load().document, 'c2')).toEqual({ ...slot, index: 1 })
    expect(placeOf(load().document, 'table')).toBeNull()
  })

  it('moves only the outermost of what is chosen, bottom to top, never the root', () => {
    const { document } = load()
    // c3 装在选中的 b1 里跟着走；按牌堆里的顺序，不按点选的顺序
    expect(movable(document, 'table', ['c2', 'c3', 'table', 'b1', 'c1', 'ghost'])).toEqual(['c1', 'c2', 'b1'])
    expect(movable(document, 'table', ['c3'])).toEqual(['c3'])
    // 不在桌上的排在后面，里外关系照样算
    document.entities.table.slots = { area: ['f1'] }
    expect(movable(document, 'table', ['c3', 'b1', 'c1', 'f1'])).toEqual(['f1', 'b1', 'c1'])
  })

  it('leaves what was inside a deleted entity off the table', () => {
    const { entities } = run({ type: 'delete', id: 'b1' })
    expect(entities.b1).toBeUndefined()
    expect(entities.c3).toEqual({ object: 'card', face: 'front' })
    expect('discard' in slots(entities)).toBe(false)
  })

  it('refuses what cannot be done and says why, leaving the document alone', () => {
    const before = JSON.stringify(load().raw)
    const refused = (op: OcstateOp) => {
      const { result, raw } = run(op)
      expect(JSON.stringify(raw)).toBe(before)
      return result.ok ? null : [result.error, result.name]
    }
    const deck = { owner: 'table', slot: 'deck' }
    expect(refused({ type: 'create', id: 'c1', object: 'card', to: deck })).toEqual(['entity-exists', 'c1'])
    expect(refused({ type: 'create', id: 'a/b', object: 'card', to: deck })).toEqual(['name-invalid', 'a/b'])
    expect(refused({ type: 'create', id: 'n', object: 'lost', to: deck })).toEqual(['object-missing', 'lost'])
    expect(refused({ type: 'create', id: 'n', object: 'card', face: 'side', to: deck })).toEqual(['face-unknown', 'side'])
    expect(refused({ type: 'move', id: 'ghost', to: deck })).toEqual(['entity-missing', 'ghost'])
    expect(refused({ type: 'move', id: 'c1', to: { owner: 'table', slot: 'nope' } })).toEqual(['slot-unknown', 'nope'])
    expect(refused({ type: 'move', id: 'c1', to: { owner: 'f2', slot: 'x' } })).toEqual(['object-missing', 'lost'])
    expect(refused({ type: 'move', id: 'b1', to: { owner: 'b1', slot: 'inside' } })).toEqual(['cycle', 'b1'])
    expect(refused({ type: 'move', id: 'table', to: { owner: 'b1', slot: 'inside' } })).toEqual(['root', 'table'])
    expect(refused({ type: 'delete', id: 'table' })).toEqual(['root', 'table'])
    expect(refused({ type: 'face', id: 'c1', face: 'side' })).toEqual(['face-unknown', 'side'])
    expect(refused({ type: 'rotate', id: 'c1', rotation: Number.NaN })).toEqual(['number-invalid', undefined])
    expect(refused({ type: 'move', id: 'f1', to: { owner: 'table', slot: 'area', x: Number.NaN } })).toEqual(['number-invalid', undefined])
    expect(refused({ type: 'move', id: 'f1', to: { ...deck, index: -1 } })).toEqual(['number-invalid', undefined])
    // 不认识的操作不能当成别的来做
    expect(refused({ type: 'swap', id: 'c1' } as unknown as OcstateOp)).toEqual(['op-unknown', undefined])
  })

  it('writes through to the parsed JSON so unknown fields survive', () => {
    const { raw } = run({ type: 'move', id: 'c3', to: { owner: 'table', slot: 'discard' } })
    expect(raw.note).toBe('kept')
    expect(raw.entities.b1).toEqual({ object: 'box', extra: 1 })
  })
})
