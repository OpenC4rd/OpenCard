import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { marketPackage } from '../marketTestData'
import { MarketError } from '../services/marketService'
import { createMarketStore } from './marketStore'

const repositories = ref<string[]>([])
const service = { fetchIndex: vi.fn(), downloadVersion: vi.fn() }
let time = 0
const theme = marketPackage('theme', [{ version: '1.1.0' }])
const createStore = () => createMarketStore({ repositories, service, now: () => time })

beforeEach(() => {
  vi.resetAllMocks()
  repositories.value = ['a/one', 'b/two']
  time = 0
})

describe('marketStore', () => {
  it('keeps one market usable when another fails', async () => {
    service.fetchIndex.mockImplementation(async (repository: string) => {
      if (repository === 'b/two') throw new MarketError('missing')
      return [theme]
    })
    const store = createStore()
    const loading = store.load()
    expect(store.markets.value.map(market => market.loading)).toEqual([true, true])
    await loading
    expect(store.markets.value.map(({ error, packages }) => [error, packages.length])).toEqual([[null, 1], ['missing', 0]])
    expect(store.findUpdate('alice/theme@1.0.0')?.version).toBe('1.1.0')
  })

  it('reads again only when expired, refreshed, failed or newly added', async () => {
    repositories.value = ['a/one']
    service.fetchIndex.mockResolvedValue([theme])
    const store = createStore()
    await Promise.all([store.load(), store.load()])
    time = 9 * 60_000
    await store.load()
    expect(service.fetchIndex).toHaveBeenCalledTimes(1)
    await store.load(true)
    expect(service.fetchIndex).toHaveBeenLastCalledWith('a/one', true)
    time += 11 * 60_000
    service.fetchIndex.mockRejectedValueOnce(new MarketError('offline'))
    await store.load()
    expect(store.markets.value[0]).toMatchObject({ error: 'offline', packages: [theme] })
    repositories.value = ['a/one', 'b/two']
    service.fetchIndex.mockClear()
    await store.load()
    expect(service.fetchIndex.mock.calls.map(([repository]) => repository)).toEqual(['a/one', 'b/two'])
    repositories.value = ['b/two']
    expect(store.markets.value.map(({ repository }) => repository)).toEqual(['b/two'])
  })

  it('shares a running download and forgets it afterwards', async () => {
    let finish!: (value: unknown) => void
    let report!: (progress: number) => void
    service.downloadVersion.mockImplementation((_version, onProgress) => {
      report = onProgress
      return new Promise(resolve => { finish = resolve })
    })
    const store = createStore()
    const first = store.download(theme.latest)
    expect(store.download(theme.latest)).toBe(first)
    report(0.5)
    expect(store.downloads.get(theme.latest.fingerprint)?.progress).toBe(0.5)
    finish({ path: '/x' })
    await first
    report(1)
    expect(store.downloads.size).toBe(0)
  })
})
