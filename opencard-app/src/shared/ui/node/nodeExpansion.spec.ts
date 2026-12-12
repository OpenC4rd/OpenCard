// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { resolveSelectionExpansion } from './nodeExpansion'

const parents = new Map([['a1', 'a'], ['a11', 'a1'], ['b1', 'b']])

describe('resolveSelectionExpansion', () => {
  it('adds the ancestors of the selection', () => {
    expect(resolveSelectionExpansion({ mode: 'expand', selectedKeys: ['a11'], expandedKeys: ['b'], parents })).toEqual(['b', 'a1', 'a'])
  })

  it('keeps only the selected branch when exclusive', () => {
    expect(resolveSelectionExpansion({ mode: 'expand-exclusive', selectedKeys: ['a'], expandedKeys: ['b', 'a1'], parents })).toEqual(['a1'])
  })

  it('returns null when nothing changes', () => {
    expect(resolveSelectionExpansion({ mode: 'expand', selectedKeys: ['a1'], expandedKeys: ['a'], parents })).toBeNull()
  })
})
