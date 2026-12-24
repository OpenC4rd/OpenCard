/** 牌桌图片的预下载：清单一到就全部下，同时只下几张；进度隔一会儿报一次。下过的不再下，断线重连也不会。 */
import { shallowRef } from 'vue'
import type { TableProgress } from './tableProtocol'

/** 浏览器对同一台主机最多同时开 6 个连接，留两个给别的。 */
const PARALLEL = 4
const REPORT_INTERVAL_MS = 250
const RETRY_DELAY_MS = 1000
const MAX_TRIES = 3

/** 和画面上的 `<img>` 走同一种请求，下好的才会直接从缓存里出来。 */
export function loadImage(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve()
    image.onerror = () => reject(new Error(url))
    image.src = url
  })
}

export function createTableAssets(load: (hash: string) => Promise<void>, report: (progress: TableProgress) => void) {
  /** 已经下好、可以画的。 */
  const loaded = shallowRef<ReadonlySet<string>>(new Set())
  const done = new Set<string>()
  const busy = new Set<string>()
  const tries = new Map<string, number>()
  let wanted: string[] = []
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function publish(): void {
    clearTimeout(timer)
    timer = undefined
    loaded.value = new Set(done)
    report({ done: wanted.filter(hash => done.has(hash)).length, total: wanted.length })
  }

  async function download(hash: string): Promise<void> {
    busy.add(hash)
    try {
      await load(hash)
      done.add(hash)
      if (!stopped) timer ??= setTimeout(publish, REPORT_INTERVAL_MS)
    } catch {
      const failed = (tries.get(hash) ?? 0) + 1
      tries.set(hash, failed)
      // 等的时候仍占着一个名额，主机忙不过来时不会越催越急
      if (failed < MAX_TRIES && !stopped) await new Promise(resolve => { setTimeout(resolve, RETRY_DELAY_MS) })
    }
    busy.delete(hash)
    pump()
  }

  function pump(): void {
    for (const hash of wanted) {
      if (stopped || busy.size >= PARALLEL) return
      if (!done.has(hash) && !busy.has(hash) && (tries.get(hash) ?? 0) < MAX_TRIES) void download(hash)
    }
  }

  return {
    loaded,
    /** 换成这份清单，马上报一次进度；以前下不来的再试。 */
    want(hashes: Iterable<string>): void {
      wanted = [...new Set(hashes)]
      tries.clear()
      publish()
      pump()
    },
    stop(): void {
      stopped = true
      clearTimeout(timer)
    },
  }
}
