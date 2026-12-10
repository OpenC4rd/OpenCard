import { describe, expect, it } from 'vitest'
import { createBlock, createCardFace, getBlockProperty, type CardFace } from '../../entities/card/model'
import { findAdjacentLayer, moveBlockLayer } from './cdeBlockLayers'

function createFace(blocks: readonly (readonly [id: string, zIndex?: string, visible?: string])[]): CardFace {
  const face = createCardFace({ id: 'front' })
  face.children = blocks.map(([id, zIndex, visible]) => ({
    block: createBlock('text-block', { id, ...(zIndex ? { zIndex } : {}), ...(visible ? { visible } : {}) }),
    location: { id: `at-${id}`, type: 'simple-container-location', anchor: 'lt', x: '0', y: '0' },
  }))
  return face
}

/** 从下到上。 */
const stack = (face: CardFace) => {
  const ids: string[] = []
  const zIndexOf = (id: string) => Number(getBlockProperty(face.children.find(child => child.block.id === id)!.block, 'zIndex') ?? 0)
  for (const { block } of face.children) ids.push(block.id)
  return ids.sort((left, right) => zIndexOf(left) - zIndexOf(right))
}

describe('block layers', () => {
  it('steps over exactly one block, whether or not zIndex ties', () => {
    const face = createFace([['a'], ['top', '5'], ['b'], ['mid', '2'], ['c']])
    expect(stack(face)).toEqual(['a', 'b', 'c', 'mid', 'top'])
    const seen: string[][] = []
    while (moveBlockLayer(face, 'a', 1)) seen.push(stack(face))
    expect(seen).toEqual([
      ['b', 'a', 'c', 'mid', 'top'], ['b', 'c', 'a', 'mid', 'top'], ['b', 'c', 'mid', 'a', 'top'], ['b', 'c', 'mid', 'top', 'a'],
    ])
    while (moveBlockLayer(face, 'a', -1)) continue
    expect(stack(face)).toEqual(['a', 'b', 'c', 'mid', 'top'])
    // 只有被移动的块改了 zIndex。
    expect(face.children.map(({ block }) => [block.id, getBlockProperty(block, 'zIndex') ?? '0']).sort())
      .toEqual([['a', '0'], ['b', '0'], ['c', '0'], ['mid', '2'], ['top', '5']])
  })

  it('skips hidden blocks, stops at the ends and leaves flow containers alone', () => {
    const face = createFace([['a'], ['ghost', '0', 'false'], ['b']])
    expect(findAdjacentLayer(face, 'a', 1)).toBe('b')
    expect(findAdjacentLayer(face, 'a', -1)).toBeNull()
    expect(findAdjacentLayer(face, 'missing', 1)).toBeNull()
    const flow = createBlock('flow-container-block', { id: 'flow' })
    flow.children = ['x', 'y'].map((id, index) => ({
      block: createBlock('text-block', { id }),
      location: { id: `at-${id}`, type: 'flow-container-location', index: String(index), align: 'start' },
    }))
    expect(moveBlockLayer(flow, 'x', 1)).toBe(false)
  })
})
