// @vitest-environment node
import { expect, it } from 'vitest'
import type { OcstateDocument } from '../../entities/ocstate/ocstate'
import { buildOcstateScene } from '../../entities/ocstate/ocstateScene'
import { placeScene } from '../ocstate/ocstateGeometry'
import { addPanelOp } from './addPanel'

function add(slot: object, more: OcstateDocument['entities'] = {}) {
  const document: OcstateDocument = {
    format: 'ocstate', version: 1, root: 'table',
    objects: {
      // 桌子自己有藏东西的槽位，也不会再放一张桌子
      table: { slots: { deck: { view: 'count' }, area: {} }, faces: { top: { w: 100, h: 100, layout: {
        deck: { x: 0, y: 70, w: 30, h: 30 }, area: { x: 0, y: 0, w: 100, h: 100, ...slot },
      } } } },
      card: { slots: { note: { view: 'later' as 'count' } }, faces: { front: { w: 10, h: 10 } } },
      mat: { slots: { hand: { view: 'hidden' } }, faces: { open: { w: 40, h: 20 } } },
    },
    entities: { table: { object: 'table', slots: { area: Object.keys(more) } }, ...more },
  }
  return addPanelOp(document, placeScene(buildOcstateScene(document).root!), 'new')
}

it('puts a panel where nothing is in the way', () => {
  // 左下角是牌堆，往右挪过去
  expect(add({ arrange: 'free' })).toEqual({ type: 'create', id: 'new', object: 'mat', to: { owner: 'table', slot: 'area', index: 0, x: 60, y: 90 } })
  expect(add({ arrange: 'free' }, { c: { object: 'card', x: 65, y: 90 } })).toMatchObject({ to: { x: 60, y: 70 } })
})

it('needs an area where things can lie anywhere', () => {
  expect(add({ arrange: 'row' })).toBeNull()
})
