/** 所有集市的索引和正在进行的下载。集市各读各的，一个读不出来不影响别的。 */
import { computed, shallowReactive, type Ref } from 'vue'
import { publishAppOutput } from '../../logging/appOutput'
import { useAppSettingsStore } from '../../settings/store/appSettingsStore'
import type { StoredResourcePackage } from '../../workspace/model/storedResourcePackage'
import { findMarketUpdate, type MarketPackage, type MarketVersion } from '../model/marketIndex'
import { OFFICIAL_MARKET_REPOSITORY } from '../model/marketRepository'
import { marketService, MarketError, type MarketErrorCode, type MarketService } from '../services/marketService'

const INDEX_TTL_MS = 10 * 60_000

export type MarketState = {
  repository: string
  loading: boolean
  error: MarketErrorCode | null
  /** 刷新失败时留着上次读到的。 */
  packages: readonly MarketPackage[]
  /** 上次读成功的时间；没读成功过是 null。 */
  loadedAt: number | null
}

export type MarketDownload = { version: MarketVersion; progress: number }

export function createMarketStore(options: {
  repositories: Readonly<Ref<readonly string[]>>
  service: Pick<MarketService, 'fetchIndex' | 'downloadVersion'>
  now?: () => number
}) {
  const now = options.now ?? Date.now
  const states = shallowReactive(new Map<string, MarketState>())
  const loads = new Map<string, Promise<void>>()
  /** 键是包内容的指纹。 */
  const downloads = shallowReactive(new Map<string, MarketDownload>())
  const downloadRuns = new Map<string, Promise<StoredResourcePackage>>()

  const markets = computed<readonly MarketState[]>(() => options.repositories.value.map(repository => (
    states.get(repository) ?? { repository, loading: false, error: null, packages: [], loadedAt: null }
  )))
  const packages = computed(() => markets.value.flatMap(market => market.packages))

  function loadMarket(market: MarketState, refresh: boolean): Promise<void> {
    const { repository, loadedAt, error } = market
    const running = loads.get(repository)
    if (running) return running
    if (!refresh && !error && loadedAt !== null && now() - loadedAt < INDEX_TTL_MS) return Promise.resolve()
    states.set(repository, { ...market, loading: true })
    const run = options.service.fetchIndex(repository, refresh).then(
      loaded => { states.set(repository, { repository, loading: false, error: null, packages: loaded, loadedAt: now() }) },
      (cause: unknown) => {
        const code = cause instanceof MarketError ? cause.code : 'offline'
        states.set(repository, { ...market, loading: false, error: code })
        publishAppOutput({ severity: 'warning', message: `[market] ${repository}: ${code}`, detail: String(cause) })
      },
    ).finally(() => loads.delete(repository))
    loads.set(repository, run)
    return run
  }

  /** 读还没读过、上次失败或已经过期的集市；`refresh` 全部重读。失败记在各自的状态里，不抛出。 */
  async function load(refresh = false): Promise<void> {
    await Promise.all(markets.value.map(market => loadMarket(market, refresh)))
  }

  /** 同一份内容正在下载时等同一次。 */
  function download(version: MarketVersion): Promise<StoredResourcePackage> {
    const { fingerprint } = version
    const running = downloadRuns.get(fingerprint)
    if (running) return running
    downloads.set(fingerprint, { version, progress: 0 })
    const run = options.service.downloadVersion(version, progress => {
      // 进度走另一条通道，可能比结果晚到；每收到一块就报一次，不到百分之一不值得重画
      const shown = downloads.get(fingerprint)?.progress
      if (shown !== undefined && Math.abs(progress - shown) >= 0.01) downloads.set(fingerprint, { version, progress })
    }).finally(() => {
      downloads.delete(fingerprint)
      downloadRuns.delete(fingerprint)
    })
    downloadRuns.set(fingerprint, run)
    return run
  }

  return {
    repositories: options.repositories,
    markets,
    packages,
    downloads: downloads as ReadonlyMap<string, MarketDownload>,
    load,
    download,
    findUpdate: (coordinate: string) => findMarketUpdate(packages.value, coordinate),
  }
}

const { settings } = useAppSettingsStore()
const marketStore = createMarketStore({
  repositories: computed(() => [OFFICIAL_MARKET_REPOSITORY, ...settings.value.market.repositories]),
  service: marketService,
})

export function useMarketStore() {
  return marketStore
}
