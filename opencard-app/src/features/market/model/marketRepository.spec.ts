// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { normalizeMarketRepositories, normalizeMarketRepository } from './marketRepository'

describe('marketRepository', () => {
  it('reads a repository from its short name or its address', () => {
    for (const value of ['alice/cards', ' https://github.com/alice/cards ', 'https://github.com/alice/cards.git', 'github.com/alice/cards/']) {
      expect(normalizeMarketRepository(value)).toBe('alice/cards')
    }
    for (const value of ['', 'alice', 'alice/..', 'https://example.com/alice/cards', 'alice/cards/issues', 'a b/c', 3]) {
      expect(normalizeMarketRepository(value)).toBeNull()
    }
  })

  it('drops unreadable, repeated and official entries', () => {
    expect(normalizeMarketRepositories(['alice/cards', 'nope', 'Alice/Cards', 'openc4rd/Packages', 'bob/x'])).toEqual(['alice/cards', 'bob/x'])
    expect(normalizeMarketRepositories(null)).toEqual([])
  })
})
