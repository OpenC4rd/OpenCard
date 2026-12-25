// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { OcstateDocument } from '../../entities/ocstate/ocstate'
import { buildOcstateScene } from '../../entities/ocstate/ocstateScene'
import { transformPoint } from '../card-rendering/geometry/matrix2d'
import { boardWhile, heldNodes, planDrop, type DragItem } from './ocstateDrop'
import { entitiesWithin, entityAt, pileOf, placeScene, slotAt } from './ocstateGeometry'

/** 一张 600×400 的桌子：整面自由摆放，右上角一摞、下方一排；板子自己还有一个自由槽位。 */
const document: OcstateDocument = {
  format: 'ocstate', version: 1, root: 'table',
  objects: {
    table: {
      slots: { deck: {}, hand: {}, area: {} },
      faces: { default: { w: 600, h: 400, layout: {
        deck: { x: 500, y: 0, w: 100, h: 100 },
        hand: { x: 0, y: 300, w: 400, h: 100, arrange: 'row' },
        area: { x: 0, y: 0, w: 600, h: 400, arrange: 'free' },
      } } },
    },
    board: { slots: { spot: {} }, faces: { default: { w: 200, h: 100, layout: { spot: { x: 0, y: 0, w: 100, h: 100, arrange: 'free' } } } } },
    card: { faces: { front: { w: 60, h: 90 } } },
    token: { faces: { front: { w: 20, h: 20 } } },
  },
  entities: {
    table: { object: 'table', slots: { deck: ['d1', 'd2'], hand: ['h1', 'h2'], area: ['board', 'a1', 'a2', 'a3'] } },
    // 板子转了 90°：中心 (200,150)，占 x 150–250、y 50–250
    board: { object: 'board', x: 200, y: 150, rotation: 90, slots: { spot: ['s1'] } },
    s1: { object: 'token', x: 20, y: 20 },
    a1: { object: 'card', x: 400, y: 200 }, a2: { object: 'card', x: 400, y: 200 }, a3: { object: 'token', x: 380, y: 170 },
    d1: { object: 'card' }, d2: { object: 'card' }, h1: { object: 'card' }, h2: { object: 'card' },
  },
}
const table = placeScene(buildOcstateScene(document).root!)
const item = (id: string, dx = 0, dy = 0): DragItem => ({ id, node: { ...table.nodes.get(id)!.node }, dx, dy, angle: 0 })
const fresh = (object: 'card' | 'token', id = 'new'): DragItem => {
  const like = item(object === 'card' ? 'a1' : 'a3')
  return { ...like, id, node: { ...like.node, id } }
}
const plan = (items: DragItem[], x: number, y: number, snap = 5) => planDrop(table, items, items[0], { x, y }, snap)

describe('what is under the pointer', () => {
  it('finds the topmost entity, through rotation and nesting', () => {
    expect(entityAt(table, { x: 380, y: 170 })).toBe('a3')
    expect(entityAt(table, { x: 410, y: 210 })).toBe('a2')
    // s1 在板子局部 (20,20)，随板子转到桌面 (230,70)
    const spot = table.slots.get('board/spot')!
    expect(transformPoint(spot.matrix, { x: 20, y: 20 })).toEqual({ x: 230, y: 70 })
    expect(entityAt(table, { x: 230, y: 70 })).toBe('s1')
    expect(entityAt(table, { x: 160, y: 240 })).toBe('board')
    expect(entityAt(table, { x: 5, y: 5 })).toBe('table')
    expect(entityAt(table, { x: -5, y: 5 })).toBeNull()
  })

  it('frames only what is wholly inside, and a container instead of its contents', () => {
    expect(entitiesWithin(table, { x: 440, y: 260 }, { x: 360, y: 150 })).toEqual(['a1', 'a2', 'a3'])
    expect(entitiesWithin(table, { x: 360, y: 160 }, { x: 395, y: 260 })).toEqual(['a3'])
    // 板子转过，占 x 150–250、y 50–250
    expect(entitiesWithin(table, { x: 149, y: 49 }, { x: 251, y: 251 })).toEqual(['board'])
    expect(entitiesWithin(table, { x: 215, y: 55 }, { x: 245, y: 85 })).toEqual(['s1'])
  })

  it('marks what a tall pile hides', () => {
    const ids = Array.from({ length: 15 }, (_, index) => `t${index}`)
    const tall = buildOcstateScene({
      ...document,
      objects: { ...document.objects, card: { faces: { front: { w: 60, h: 90, image: 'x' } } } },
      entities: { table: { object: 'table', slots: { deck: ids } }, ...Object.fromEntries(ids.map(id => [id, { object: 'card' }])) },
    })
    const deck = tall.root!.slots.find(({ name }) => name === 'deck')!
    expect(deck.children.filter(({ covered }) => covered).map(({ id }) => id)).toEqual(['t12', 't13'])
  })

  it('picks the slot a drop belongs to', () => {
    const at = (x: number, y: number, skip: string[] = []) => {
      const slot = slotAt(table, { x, y }, new Set(skip))
      return slot && `${slot.owner}/${slot.slot.name}`
    }
    expect(at(5, 5)).toBe('table/area')
    // 指着牌堆里的牌、牌堆的空处，都是牌堆，不是铺在下面的 area
    expect(at(550, 50)).toBe('table/deck')
    expect(at(505, 95)).toBe('table/deck')
    expect(at(410, 210)).toBe('table/area')
    // 板子露出的槽位（转到了上半边）放进板子；板子的其他地方就是放在板子所在的桌面上
    expect(at(200, 100)).toBe('board/spot')
    expect(at(200, 220)).toBe('table/area')
    expect(at(200, 100, ['board'])).toBe('table/area')
    expect(at(700, 50)).toBeNull()
  })

  it('knows which entities make up a pile', () => {
    expect(pileOf(table, 'a1')).toEqual(['a1', 'a2'])
    expect(pileOf(table, 'd2')).toEqual(['d1', 'd2'])
    expect(pileOf(table, 'h1')).toEqual(['h1'])
    expect(pileOf(table, 'table')).toEqual(['table'])
  })
})

describe('planDrop', () => {
  it('drops at the centre of what is held, to a tenth of a millimetre', () => {
    const result = plan([item('a3', 3.33, -2)], 300, 60)!
    expect(result.places).toEqual([{ owner: 'table', slot: 'area', x: 303.3, y: 58 }])
    expect(result.pile).toBe(0)
    expect(result.landing).toMatchObject([{ id: 'a3', x: 293.3, y: 48 }])
  })

  it('snaps onto something of the same size and keeps the rest of the group in formation', () => {
    const result = plan([fresh('card'), { ...fresh('card', 'second'), dx: 40 }], 402, 203)!
    expect(result.places).toEqual([
      { owner: 'table', slot: 'area', x: 400, y: 200 }, { owner: 'table', slot: 'area', x: 440, y: 200 },
    ])
    expect(result.pile).toBe(2)
    // 大小不同的不会叠到一起
    expect(plan([fresh('token')], 402, 203)!.places).toMatchObject([{ x: 402, y: 203 }])
    expect(plan([fresh('card')], 402, 203, 1)!.places).toMatchObject([{ x: 402, y: 203 }])
  })

  it('keeps every centre of a group inside the slot, in formation while it fits', () => {
    // 一组伸出右边和下边，整组挪进来；叠着的还叠着
    const group = [item('a1'), item('a2'), { ...item('a3'), dx: 150, dy: 60 }]
    expect(plan(group, 500, 380)!.places).toMatchObject([{ x: 450, y: 340 }, { x: 450, y: 340 }, { x: 600, y: 400 }])
    expect(plan(group, 500, 380)!.at).toEqual({ x: 450, y: 340 })
    // 比槽位还宽就挤一挤，不会摞到一起
    const wide = [0, 400, 800].map((dx, order) => ({ ...fresh('token', `w${order}`), dx }))
    expect(plan(wide, 100, 290)!.places.map(({ x }) => x)).toEqual([0, 300, 600])
    // 对准了一摞时这一摞不动
    expect(plan([fresh('card'), { ...fresh('card', 'far'), dx: 300 }], 401, 200)!.places).toMatchObject([{ x: 400 }, { x: 600 }])
  })

  it('measures inside the slot when its owner is turned', () => {
    const result = plan([fresh('token')], 210, 90)!
    expect(result.target.owner).toBe('board')
    expect(result.places).toEqual([{ owner: 'board', slot: 'spot', x: 40, y: 40 }])
  })

  it('goes on top of a stack and between the cards of a row', () => {
    expect(plan([fresh('card'), fresh('card', 'second')], 550, 50)).toMatchObject({
      places: [{ owner: 'table', slot: 'deck' }, { owner: 'table', slot: 'deck' }], pile: 2,
    })
    // h1 中心 169、h2 中心 231；放在两张中间，排完三张居中
    const between = plan([fresh('card')], 200, 350)!
    expect(between.places).toEqual([{ owner: 'table', slot: 'hand', index: 1 }])
    expect(between.landing[0].cx).toBe(200)
    expect(plan([item('h1')], 390, 350)!.places).toEqual([{ owner: 'table', slot: 'hand' }])
  })

  it('has no answer where there is no slot', () => {
    expect(plan([item('a3')], 700, 50)).toBeNull()
  })
})

describe('while things are held', () => {
  const board = (items: DragItem[], x: number, y: number) => placeScene(boardWhile(table.root, items, plan(items, x, y)))

  it('draws one of each pile, relative to the pointer', () => {
    expect(heldNodes([item('a3', 1, 2), { ...item('a3', 1, 2), angle: 90 }])).toMatchObject([{ x: -9, y: -8, rotation: 90 }])
  })

  it('leaves no trace where they came from and repaints nothing else', () => {
    const lifted = board([item('a2')], 700, 50)
    expect(lifted.nodes.has('a2')).toBe(false)
    expect(lifted.slots.get('table/area')!.slot.piles).toEqual([])
    expect(lifted.nodes.get('a1')!.node).toMatchObject({ cx: 400, cy: 200 })
    expect(lifted.slots.get('table/deck')!.slot).toBe(table.slots.get('table/deck')!.slot)
    expect(boardWhile(table.root, [fresh('card')], null)).toBe(table.root)
  })

  it('makes room in the row it would go into, and closes up when it leaves', () => {
    const centers = (placed: typeof table) => placed.slots.get('table/hand')!.slot.children.map(({ id, cx }) => [id, cx])
    expect(centers(board([fresh('card')], 200, 350))).toEqual([['h1', 138], ['h2', 262]])
    expect(centers(board([item('h1')], 700, 50))).toEqual([['h2', 200]])
  })
})
