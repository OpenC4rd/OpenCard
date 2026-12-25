// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { OcstateDocument } from '../../entities/ocstate/ocstate'
import { applyOcstateOps } from '../../entities/ocstate/ocstateOps'
import { buildOcstateScene } from '../../entities/ocstate/ocstateScene'
import { arrowDelta, commandForKey, commandMenu, commandOps, nudgeOps, type OcstateCommand, type OcstateMode } from './ocstateCommands'
import { placeScene } from './ocstateGeometry'

/** 桌上：`area` 自由摆放着三张牌和一块转了 90° 的板子，`deck` 是一摞；`off` 不在桌上，`lost` 的物体找不到了。 */
const load = (): OcstateDocument => ({
  format: 'ocstate', version: 1, root: 'table',
  objects: {
    table: { slots: { area: {}, deck: {} }, faces: { default: { w: 600, h: 400, layout: {
      area: { x: 0, y: 0, w: 600, h: 400, arrange: 'free' }, deck: { x: 500, y: 0, w: 100, h: 100 },
    } } } },
    board: { slots: { spot: {} }, faces: { default: { w: 200, h: 100, layout: { spot: { x: 0, y: 0, w: 200, h: 100, arrange: 'free' } } } } },
    card: { faces: { front: { w: 60, h: 90 }, back: { w: 60, h: 90 } } },
  },
  entities: {
    table: { object: 'table', slots: { area: ['a', 'b', 'c', 'board'], deck: ['d1', 'd2'] } },
    a: { object: 'card', face: 'front', x: 100, y: 100 }, b: { object: 'card', face: 'back', x: 200, y: 100, rotation: 270 }, c: { object: 'card', x: 300, y: 100 },
    board: { object: 'board', x: 300, y: 300, rotation: 90, slots: { spot: ['s'] } }, s: { object: 'card', face: 'front', x: 50, y: 50 },
    d1: { object: 'card' }, d2: { object: 'card' }, off: { object: 'card', face: 'front' }, lost: { object: 'gone' },
  },
})

const place = (document: OcstateDocument) => placeScene(buildOcstateScene(document).root!)

function after(command: OcstateCommand, ids: string[]): OcstateDocument {
  const document = load()
  expect(applyOcstateOps(document, commandOps(command, document, place(document), ids))).toEqual({ ok: true })
  return document
}

describe('commands on what is selected', () => {
  it('turns things over to their next face, and leaves alone what has only one', () => {
    const { entities } = after('flip', ['a', 'b', 'c', 'board', 'off', 'lost', 'nobody'])
    // c 没写面，显示的是第一面，翻过去是第二面
    expect([entities.a.face, entities.b.face, entities.c.face, entities.off.face]).toEqual(['back', 'front', 'back', 'back'])
    expect(commandOps('flip', load(), place(load()), ['board', 'lost'])).toEqual([])
  })

  it('turns a quarter either way and comes back round to no rotation at all', () => {
    expect(after('turn-right', ['a', 'b', 'lost']).entities).toMatchObject({ a: { rotation: 90 }, lost: { rotation: 90 } })
    expect('rotation' in after('turn-right', ['b']).entities.b).toBe(false)
    expect(after('turn-left', ['a', 'b']).entities).toMatchObject({ a: { rotation: 270 }, b: { rotation: 180 } })
  })

  it('brings a group to the front or sends it to the back without shuffling it', () => {
    expect(after('to-front', ['b', 'a']).entities.table.slots).toMatchObject({ area: ['c', 'board', 'a', 'b'] })
    expect(after('to-back', ['board', 'b']).entities.table.slots).toMatchObject({ area: ['b', 'board', 'a', 'c'] })
    // 叠放顺序变了，位置不变
    expect(after('to-front', ['a']).entities.a).toMatchObject({ x: 100, y: 100 })
  })

  it('takes things off the table or deletes them, never the table itself', () => {
    const taken = after('off-table', ['table', 'a', 'off'])
    expect(taken.entities.table.slots!.area).toEqual(['b', 'c', 'board'])
    expect(taken.entities.a).toEqual({ object: 'card', face: 'front' })
    expect(Object.keys(after('delete', ['table', 'a', 'off']).entities)).toEqual(['table', 'b', 'c', 'board', 's', 'd1', 'd2', 'lost'])
  })

  it('offers only what can be done', () => {
    const keys = (ids: string[], mode: OcstateMode = 'edit') => commandMenu(load(), place(load()), ids, mode, command => command).map(entry => entry.key)
    expect(keys(['a'])).toEqual(['flip', 'turn-right', 'turn-left', 'to-front', 'to-back', 'off-table', 'delete'])
    expect(keys(['off'])).toEqual(['flip', 'turn-right', 'turn-left', 'delete'])
    expect(keys(['table'])).toEqual(['turn-right', 'turn-left'])
    expect(keys([])).toEqual([])
    // 试玩时能洗牌、掷一次，不能删东西
    expect(keys(['d1'], 'play')).toEqual(['flip', 'shuffle', 'roll', 'turn-right', 'turn-left', 'to-front', 'to-back', 'off-table'])
    expect(keys(['board'], 'play')).toEqual(['turn-right', 'turn-left', 'to-front', 'to-back', 'off-table'])
  })
})

describe('shuffling and rolling', () => {
  /** 一摞 c1–c4，中间夹着别处的 x，上面压着一颗骰子和别处的 y；旁边还有一摞 e1–e2。 */
  const pile = (): OcstateDocument => {
    const document = load()
    document.objects.die = { faces: Object.fromEntries(['1', '2', '3', '4', '5', '6'].map(face => [face, { w: 16, h: 16 }])) }
    const card = (x: number) => ({ object: 'card', face: 'back', x, y: 50 })
    document.entities = {
      table: { object: 'table', slots: { area: ['c1', 'e1', 'x', 'c2', 'c3', 'e2', 'c4', 'die', 'y'] } },
      c1: card(100), c2: card(100), c3: card(100), c4: card(100), e1: card(400), e2: card(400), x: card(200), y: card(300),
      die: { object: 'die', face: '1', x: 100, y: 50 },
    }
    return document
  }
  const ask = (command: OcstateCommand, ids: string[]) => {
    const document = pile()
    return commandOps(command, document, place(document), ids)
  }

  it('asks for the whole pile under the pointer, without what merely sits on it', () => {
    expect(ask('shuffle', ['c4'])).toEqual([{ type: 'shuffle', ids: ['c1', 'c2', 'c3', 'c4'] }])
    // 选中同一摞里的好几张也只洗一次
    expect(ask('shuffle', ['c1', 'c2', 'e1'])).toEqual([{ type: 'shuffle', ids: ['c1', 'c2', 'c3', 'c4'] }, { type: 'shuffle', ids: ['e1', 'e2'] }])
    expect(ask('shuffle', ['x', 'die'])).toEqual([])
  })

  it('rolls only what has more than one face', () => {
    expect(ask('roll', ['die', 'c1', 'table'])).toEqual([{ type: 'roll', ids: ['die', 'c1'] }])
    expect(ask('roll', ['table'])).toEqual([])
  })
})

describe('nudging with the arrow keys', () => {
  const document = load()
  const table = placeScene(buildOcstateScene(document).root!)

  it('moves by the way the table faces, whatever things are turned to, keeping their order', () => {
    expect(nudgeOps(document, table, ['a', 'c'], { x: 1, y: 0 })).toEqual([
      { type: 'move', id: 'a', to: { owner: 'table', slot: 'area', index: 0, x: 101, y: 100 } },
      { type: 'move', id: 'c', to: { owner: 'table', slot: 'area', index: 2, x: 301, y: 100 } },
    ])
    // 板子转了 90°：在桌面上往右，是板子自己的往上
    expect(nudgeOps(document, table, ['s'], { x: 10, y: 0 })).toEqual([
      { type: 'move', id: 's', to: { owner: 'board', slot: 'spot', index: 0, x: 50, y: 40 } },
    ])
    // 装在板子里的跟着板子走，不再单独挪
    expect(nudgeOps(document, table, ['board', 's'], { x: 0, y: 1 })).toMatchObject([{ id: 'board', to: { x: 300, y: 301 } }])
  })

  it('stops at the edge of the slot without breaking up the group', () => {
    const moved = nudgeOps(document, table, ['a', 'c'], { x: -150, y: 0 })
    expect(moved).toMatchObject([{ id: 'a', to: { x: 0, y: 100 } }, { id: 'c', to: { x: 200, y: 100 } }])
  })

  it('does nothing when any of them is held in place by its slot', () => {
    expect(nudgeOps(document, table, ['a', 'd1'], { x: 1, y: 0 })).toEqual([])
    expect(nudgeOps(document, table, ['table', 'off'], { x: 1, y: 0 })).toEqual([])
  })
})

it('reads the canvas shortcuts and leaves the ones with a modifier to the application', () => {
  const key = (init: Partial<KeyboardEvent>) => ({ key: '', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...init }) as KeyboardEvent
  expect(['f', 'F', 'r', 'Delete', 'Backspace', 's', 'D', 'x'].map(name => commandForKey(key({ key: name }))))
    .toEqual(['flip', 'flip', 'turn-right', 'delete', 'delete', 'shuffle', 'roll', null])
  expect(commandForKey(key({ key: 'R', shiftKey: true }))).toBe('turn-left')
  expect(commandForKey(key({ key: 'r', metaKey: true }))).toBeNull()
  expect([arrowDelta(key({ key: 'ArrowLeft' })), arrowDelta(key({ key: 'ArrowDown', shiftKey: true })), arrowDelta(key({ key: 'f' }))])
    .toEqual([{ x: -1, y: 0 }, { x: 0, y: 10 }, null])
})
