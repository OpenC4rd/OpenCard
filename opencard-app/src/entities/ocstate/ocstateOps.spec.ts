// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { normalizeOcstate, readOcstate, type OcstateDocument } from './ocstate'
import { setFace, setRotation, setSlotContents } from './ocstateOps'

function load(): { raw: Record<string, unknown>; document: OcstateDocument } {
  const raw = {
    format: 'ocstate', version: 1, root: 'table', note: 'kept',
    objects: {
      table: { slots: { deck: {}, discard: {} }, faces: { default: { w: 100, h: 100 } } },
      box: { slots: { inside: {} }, faces: { default: { w: 20, h: 20 } } },
      card: { faces: { front: { w: 6, h: 9 }, back: { w: 6, h: 9 } } },
    },
    entities: {
      table: { object: 'table', slots: { deck: ['c1', 'c2'], discard: ['b1'] } },
      b1: { object: 'box', slots: { inside: ['c3'] }, extra: 1 },
      c1: { object: 'card', face: 'back' }, c2: { object: 'card', face: 'back' }, c3: { object: 'card', face: 'front' },
    },
  }
  const result = readOcstate(JSON.stringify(raw))
  if (!result.ok) throw new Error('fixture')
  return { raw, document: result.document }
}

describe('ocstate operations', () => {
  it('changes face and rotation, dropping the default rotation', () => {
    const { document } = load()
    expect(setFace(document, 'c1', 'front')).toEqual({ ok: true })
    expect(document.entities.c1.face).toBe('front')
    expect(setFace(document, 'c1', 'side')).toEqual({ ok: false, error: 'face-unknown', name: 'side' })
    expect(setRotation(document, 'c1', 90)).toEqual({ ok: true })
    expect(setRotation(document, 'c1', 0)).toEqual({ ok: true })
    expect('rotation' in document.entities.c1).toBe(false)
    expect(setRotation(document, 'c1', Number.NaN)).toEqual({ ok: false, error: 'rotation-invalid' })
  })

  it('moves entities between slots, takes them out of their old place and leaves dropped ones off the table', () => {
    const { document } = load()
    expect(setSlotContents(document, 'table', 'discard', ['b1', 'c3', ''])).toEqual({ ok: true })
    expect(document.entities.table.slots).toEqual({ deck: ['c1', 'c2'], discard: ['b1', 'c3'] })
    expect('slots' in document.entities.b1).toBe(false)
    expect(setSlotContents(document, 'table', 'deck', ['c2'])).toEqual({ ok: true })
    expect(document.entities.table.slots?.deck).toEqual(['c2'])
  })

  it('rejects unknown slots, duplicates, cycles and moving the root', () => {
    const { document } = load()
    const before = JSON.stringify(document)
    expect(setSlotContents(document, 'table', 'nope', [])).toEqual({ ok: false, error: 'slot-unknown', name: 'nope' })
    expect(setSlotContents(document, 'table', 'deck', ['c1', 'c1'])).toEqual({ ok: false, error: 'duplicate', name: 'c1' })
    expect(setSlotContents(document, 'b1', 'inside', ['b1'])).toEqual({ ok: false, error: 'cycle', name: 'b1' })
    expect(setSlotContents(document, 'b1', 'inside', ['table'])).toEqual({ ok: false, error: 'root', name: 'table' })
    expect(setSlotContents(document, 'b1', 'inside', ['ghost'])).toEqual({ ok: false, error: 'entity-missing', name: 'ghost' })
    expect(JSON.stringify(document)).toBe(before)
  })

  it('writes through to the parsed JSON so unknown fields survive', () => {
    const parsed = JSON.parse(JSON.stringify(load().raw))
    const result = normalizeOcstate(parsed)
    if (!result.ok) throw new Error('fixture')
    expect(setSlotContents(result.document, 'table', 'discard', ['b1', 'c3'])).toEqual({ ok: true })
    expect(parsed.note).toBe('kept')
    expect(parsed.entities.b1).toEqual({ object: 'box', extra: 1 })
    expect(parsed.entities.table.slots.discard).toEqual(['b1', 'c3'])
  })
})
