// @vitest-environment node
import { ref } from 'vue'
import { describe, expect, it } from 'vitest'
import type { OcNodeCollection } from './node.types'
import { createFilterMatcher, filterNodeCollection, useNodeFilter } from './nodeFilter'

/** cards/{fire.ocdocument, ice.ocdocument}、images/{fire.png}、readme.md */
const data: OcNodeCollection = {
  rootKeys: ['cards', 'images', 'readme'],
  items: new Map([
    ['cards', { label: 'cards' }], ['fire', { label: 'Fire.ocdocument' }], ['ice', { label: 'ice.ocdocument' }],
    ['images', { label: 'images' }], ['png', { label: 'fire.png' }], ['readme', { label: 'readme.md' }],
  ]),
  children: new Map([['cards', ['fire', 'ice']], ['images', ['png']]]),
}

describe('nodeFilter', () => {
  it('returns the same collection for a blank query', () => {
    expect(filterNodeCollection(data, '  ').data).toBe(data)
  })

  it('keeps matches with their ancestors, ignoring case', () => {
    const result = filterNodeCollection(data, ' FIRE ')
    expect(result.data.rootKeys).toEqual(['cards', 'images'])
    expect(result.data.children.get('cards')).toEqual(['fire'])
    expect([...result.openKeys]).toEqual(['cards', 'images'])
  })

  it('keeps every child of a match whose children do not match, without opening it', () => {
    const result = filterNodeCollection(data, 'cards')
    expect(result.data.rootKeys).toEqual(['cards'])
    expect(result.data.children.get('cards')).toEqual(['fire', 'ice'])
    expect(result.openKeys.size).toBe(0)
  })

  it.each([
    ['*.png', 'Fire.PNG', true], ['*.png', 'fire.png.bak', false], ['fire*', 'fire.png', true], ['fire*', 'campfire.png', false],
    ['*fire*', 'campfire.png', true], ['card-?', 'card-1', true], ['card-?', 'card-10', false], ['?球', '火球', true],
    ['a.*', 'abc', false], ['(1)*', '(1).png', true], ['真的?', '真的?假的', true],
  ])('matches %s against %s: %s', (query, name, expected) => {
    expect(createFilterMatcher(query)?.(name)).toBe(expected)
  })

  it('filters a tree by wildcard', () => {
    expect(filterNodeCollection(data, '*.png').data.rootKeys).toEqual(['images'])
  })

  it('stops at cycles', () => {
    const cyclic: OcNodeCollection = { rootKeys: ['a'], items: new Map([['a', { label: 'a' }], ['b', { label: 'b' }]]),
      children: new Map([['a', ['b']], ['b', ['a']]]) }
    expect(filterNodeCollection(cyclic, 'b').data.children.get('a')).toEqual(['b'])
  })

  it('opens and closes matched ancestors without touching the saved expansion', () => {
    const query = ref('fire')
    const filter = useNodeFilter({ data: () => data, expandedKeys: () => ['images'], query: () => query.value })
    expect(filter.expandedKeys.value).toEqual(['images', 'cards'])
    expect(filter.toggle('images')).toBe(true)
    expect(filter.expandedKeys.value).toEqual(['cards'])
    expect(filter.toggle('readme')).toBe(false)
    query.value = 'fire.'
    expect(filter.expandedKeys.value).toEqual(['images', 'cards'])
    query.value = ''
    expect(filter.expandedKeys.value).toEqual(['images'])
  })
})
