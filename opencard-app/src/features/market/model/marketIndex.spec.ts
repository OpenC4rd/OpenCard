// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { findMarketUpdate, marketSubmissionUrl, matchesMarketQuery, normalizeMarketIndex } from './marketIndex'

const REPOSITORY = 'OpenC4rd/packages'
const DIGEST = 'AB'.repeat(32)
const version = (over: Record<string, unknown> = {}) => ({
  version: '1.0.1', title: 'Game Icons', description: 'Dice and weapons', license: '', cover: 'covers/12.svg',
  fonts: [{ key: 'serif', title: 'Serif' }], iconSeries: [{ key: 'dice', title: 'Dice', count: 38 }],
  url: 'https://github.com/OpenC4rd/packages/releases/download/issue-12/game-icons-1.0.1.ocpack',
  size: 1234567, sha256: DIGEST, fingerprint: DIGEST, publishedAt: '2026-12-25T00:00:00Z', issue: 12, verified: false, ...over,
})
const read = (...versions: unknown[]) => normalizeMarketIndex(REPOSITORY, {
  schema: 1, packages: [{ author: 'game-icons.net', name: 'game-icons', contributor: 'octocat', versions }],
})!

describe('normalizeMarketIndex', () => {
  it('reads the documented shape', () => {
    const [pkg] = read(version())
    expect(pkg).toMatchObject({ repository: REPOSITORY, identity: 'game-icons.net/game-icons', contributor: 'octocat' })
    expect(pkg!.latest).toMatchObject({
      coordinate: 'game-icons.net/game-icons@1.0.1', sha256: DIGEST.toLowerCase(), fingerprint: DIGEST.toLowerCase(),
      coverUrl: 'https://raw.githubusercontent.com/OpenC4rd/packages/catalog/covers/12.svg',
      iconSeries: [{ key: 'dice', title: 'Dice', count: 38 }], publishedAt: '2026-12-25T00:00:00.000Z', issue: 12, verified: false,
    })
  })

  it('skips unreadable versions and packages one by one', () => {
    for (const broken of [
      { version: '1' }, { url: 'http://example.com/a' }, { url: 'nope' }, { sha256: 'ab' }, { fingerprint: null }, { size: 0 }, { size: 'x' },
    ]) {
      expect(read(version(broken))).toEqual([])
      expect(read(version(broken), null, version({ version: '2.0.0' }))[0]!.versions.map(item => item.version)).toEqual(['2.0.0'])
    }
    expect(normalizeMarketIndex(REPOSITORY, { packages: [null, { author: '../x', name: 'y', versions: [version()] }] })).toEqual([])
    for (const value of [null, [], {}, { packages: 'x' }]) expect(normalizeMarketIndex(REPOSITORY, value)).toBeNull()
  })

  it('keeps a readable version when only its decoration is broken', () => {
    const [pkg] = read(version({ cover: '../../secret.png', publishedAt: 'soon', issue: 'x', fonts: 'x', title: ' ', verified: 'yes' }))
    expect(pkg!.latest).toMatchObject({ coverUrl: '', publishedAt: '', issue: null, fonts: [], title: 'game-icons', verified: false })
    expect(read(version({ cover: 'covers/a b#1.png' }))[0]!.latest.coverUrl).toContain('/covers/a%20b%231.png')
  })

  it('sorts versions and prefers the highest stable one', () => {
    const numbers = (...values: string[]) => read(...values.map(value => version({ version: value })))[0]!
    const pkg = numbers('1.9.0', '2.0.0-beta.1', '1.10.0+build-7', '1.9.0')
    expect(pkg.versions.map(item => item.version)).toEqual(['2.0.0-beta.1', '1.10.0+build-7', '1.9.0'])
    expect(pkg.latest.version).toBe('1.10.0+build-7')
    expect(numbers('0.1.0-a', '0.1.0-b').latest.version).toBe('0.1.0-b')
  })
})

it('matches every word of a query across names, description and resources', () => {
  const [pkg] = read(version())
  for (const query of ['', ' ', 'GAME dice', 'game-icons.net', 'weapons serif']) expect(matchesMarketQuery(pkg!, query)).toBe(true)
  expect(matchesMarketQuery(pkg!, 'game missing')).toBe(false)
})

it('finds an update only when the market is ahead', () => {
  const packages = read(version({ version: '1.2.0' }), version({ version: '2.0.0-rc.1' }))
  expect(findMarketUpdate(packages, 'game-icons.net/game-icons@1.0.0')?.version).toBe('1.2.0')
  for (const coordinate of ['game-icons.net/game-icons@1.2.0', 'game-icons.net/game-icons@2.0.0-beta', 'bob/other@0.1.0', '']) {
    expect(findMarketUpdate(packages, coordinate)).toBeNull()
  }
})

it('builds a submission address without spaces', () => {
  expect(marketSubmissionUrl(REPOSITORY, 'alice/theme@1.0.0'))
    .toBe('https://github.com/OpenC4rd/packages/issues/new?template=package.yml&title=alice%2Ftheme%401.0.0')
})
