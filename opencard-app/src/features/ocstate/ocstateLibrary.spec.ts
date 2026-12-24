// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { buildObjectLibrary, objectsForKeys, piecesForKeys } from './ocstateLibrary'
import { objectNameOf, type ObjectFile } from './useObjectFiles'

function object(path: string, document: string | null, patch: Partial<ObjectFile> = {}): ObjectFile {
  return {
    folder: `/p/${path}`, reference: path, name: objectNameOf(path), amount: 1, faces: { front: { w: 6, h: 9, image: `${path}.png` } },
    ...(document && { source: { document, card: path, profile: 'p1', fingerprint: 'abc' } }), ...patch,
  }
}

const objects = [
  object('objects/法术 10.ocobject', 'cards/法术.ocdocument'), object('objects/法术 2.ocobject', 'cards/法术.ocdocument', { amount: 3 }),
  object('objects/桌面.ocobject', 'table.ocdocument', { faces: {} }), object('tokens/金币.ocobject', null, { amount: 0 }),
]
const files = new Map(objects.map(item => [item.folder, item]))
const library = buildObjectLibrary(objects, {
  staleAction: ({ name }) => (name === '法术 2' ? { key: 'refresh' } : null),
  contextActions: key => [{ key }],
})
const find = (folder: string) => files.get(folder)
const names = (list: ObjectFile[]) => list.map(({ name }) => name)
const spells = 'group:cards/法术.ocdocument'

describe('the object library', () => {
  it('groups objects by the document they came from, or by the folder they are in', () => {
    const groups = library.rootKeys.map(key => [library.items.get(key)!.label, library.children.get(key)!.map(child => library.items.get(child)!.label)])
    expect(groups).toEqual(expect.arrayContaining([['法术', ['法术 2', '法术 10']], ['table', ['桌面']], ['tokens', ['金币']]]))
    expect(groups).toHaveLength(3)
    expect(library.items.get(spells)).toMatchObject({ draggable: true, contextActions: [{ key: spells }] })
  })

  it('shows the picture, how many when it is not one, and what to do about a changed source', () => {
    expect(library.items.get('/p/objects/法术 2.ocobject')).toMatchObject({
      visual: { type: 'image', src: 'objects/法术 2.ocobject.png' }, tail: ['×3', { key: 'refresh' }], draggable: true,
    })
    expect(library.items.get('/p/objects/法术 10.ocobject')!.tail).toEqual([])
    expect(library.items.get('/p/tokens/金币.ocobject')!.tail).toEqual(['×0'])
    expect(library.items.get('/p/objects/桌面.ocobject')!.visual).toMatchObject({ type: 'icon' })
  })

  it('turns what is dragged into objects, each once and in the order they are listed', () => {
    expect(names(objectsForKeys(['/p/objects/法术 10.ocobject', spells], library, find))).toEqual(['法术 2', '法术 10'])
    expect(names(objectsForKeys(['/p/tokens/金币.ocobject', '/p/elsewhere'], library, find))).toEqual(['金币'])
    expect(objectsForKeys([spells], library, () => null)).toEqual([])
  })

  it('puts down one of a single object, and as many as there should be of a group or a selection', () => {
    const pieces = (...keys: string[]) => names(piecesForKeys(keys, objectsForKeys(keys, library, find)))
    expect(pieces('/p/objects/法术 2.ocobject')).toEqual(['法术 2'])
    // 数量填了 0 的，单独拖也还是一个
    expect(pieces('/p/tokens/金币.ocobject')).toEqual(['金币'])
    expect(pieces(spells)).toEqual(['法术 2', '法术 2', '法术 2', '法术 10'])
    expect(pieces('/p/objects/法术 2.ocobject', '/p/tokens/金币.ocobject')).toEqual(['法术 2', '法术 2', '法术 2'])
  })
})
