/** 集市的网络与文件：读索引、下载并核对一个版本、准备投稿用的文件。界面状态在 store。 */
import { Channel, invoke } from '@tauri-apps/api/core'
import { join } from '@tauri-apps/api/path'
import { APP_CACHE_MARKET_DIRECTORY_NAME, resolveAppCachePath } from '../../../shared/storage/appStoragePaths'
import type { StoredResourcePackage } from '../../workspace/model/storedResourcePackage'
import { fileSystemService, type FileSystemService } from '../../workspace/services/fileSystemService'
import { readResourcePackageArchive } from '../../workspace/services/resourcePackageArchive'
import { useStoredResourcePackageStore, type StoredResourcePackageStore } from '../../workspace/store/storedResourcePackageStore'
import { marketIndexUrl, marketSubmissionUrl, normalizeMarketIndex, type MarketPackage, type MarketVersion } from '../model/marketIndex'

const INDEX_TIMEOUT_MS = 10_000
/** GitHub 偶尔会连续几秒返回 503，等一等再读就好。 */
const INDEX_RETRY_DELAYS_MS = [1000, 3000]
/** GitHub 表单附件的上限。 */
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
const SUBMISSION_DIRECTORY_NAME = 'submit'

/** 能告诉用户怎么办的失败；文案在 `market.errors.<code>`。 */
export type MarketErrorCode = 'offline' | 'unavailable' | 'missing' | 'unreadable' | 'mismatch' | 'published'

export class MarketError extends Error {
  constructor(readonly code: MarketErrorCode, detail = '') {
    super(detail || code)
  }
}

type DownloadProgress = { url: string; receivedBytes: number; totalBytes: number | null }

export type MarketSubmission = {
  coordinate: string
  pageUrl: string
  /** 要拖进表单的 zip；超过附件上限时没有，投稿者改填下载链接。 */
  attachmentPath: string | null
}

type MarketServiceDependencies = {
  fetch: (url: string, init: RequestInit) => Promise<Response>
  fs: Pick<FileSystemService, 'createDirectory' | 'fileExists' | 'deleteFile' | 'copyFile' | 'getFileInfo'>
  download: (
    version: MarketVersion, destinationPath: string, cacheRoot: string, onProgress: (event: DownloadProgress) => void,
  ) => Promise<void>
  readArchive: typeof readResourcePackageArchive
  stored: Pick<StoredResourcePackageStore, 'packs' | 'load' | 'importPackage'>
  cacheRoot: () => Promise<string>
  joinPath: (...segments: string[]) => Promise<string>
  randomUuid: () => string
  wait: (milliseconds: number) => Promise<void>
}

const defaultDependencies: MarketServiceDependencies = {
  fetch: (url, init) => fetch(url, init),
  fs: fileSystemService,
  download: async ({ url, sha256 }, destinationPath, cacheRoot, onProgress) => {
    await invoke('download_market_package', { url, sha256, destinationPath, cacheRoot, onProgress: new Channel(onProgress) })
  },
  readArchive: readResourcePackageArchive,
  stored: useStoredResourcePackageStore(),
  cacheRoot: () => resolveAppCachePath(APP_CACHE_MARKET_DIRECTORY_NAME),
  joinPath: join,
  randomUuid: () => crypto.randomUUID(),
  wait: milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
}

export function createMarketService(overrides: Partial<MarketServiceDependencies> = {}) {
  const { fetch, fs, download, readArchive, stored, cacheRoot, joinPath, randomUuid, wait } = { ...defaultDependencies, ...overrides }

  async function readIndex(repository: string, refresh: boolean): Promise<string> {
    try {
      const response = await fetch(marketIndexUrl(repository), {
        cache: refresh ? 'no-cache' : 'default', signal: AbortSignal.timeout(INDEX_TIMEOUT_MS),
      })
      if (response.status === 404) throw new MarketError('missing', repository)
      if (!response.ok) throw new MarketError('unavailable', `${repository}: HTTP ${response.status}`)
      return await response.text()
    } catch (error) {
      throw error instanceof MarketError ? error : new MarketError('offline', `${repository}: ${String(error)}`)
    }
  }

  async function fetchIndex(repository: string, refresh = false): Promise<MarketPackage[]> {
    let read = readIndex(repository, refresh)
    for (const delay of INDEX_RETRY_DELAYS_MS) {
      read = read.catch(async (error: unknown) => {
        if (error instanceof MarketError && error.code === 'missing') throw error
        await wait(delay)
        return readIndex(repository, refresh)
      })
    }
    const text = await read
    let value: unknown = null
    try { value = JSON.parse(text) } catch { /* 不是 JSON 和不是索引是同一回事 */ }
    const packages = normalizeMarketIndex(repository, value)
    if (!packages) throw new MarketError('unreadable', repository)
    return packages
  }

  /** 下载一个版本到软件存储；内容相同的包已经有了就直接用它。 */
  async function downloadVersion(version: MarketVersion, onProgress: (ratio: number) => void): Promise<StoredResourcePackage> {
    await stored.load()
    const existing = stored.packs.value.find(({ fingerprint }) => fingerprint === version.fingerprint)
    if (existing) return existing
    const root = await cacheRoot()
    await fs.createDirectory(root)
    const path = await joinPath(root, `${randomUuid()}.download`)
    try {
      await download(version, path, root, ({ receivedBytes, totalBytes }) => onProgress(receivedBytes / (totalBytes || version.size)))
      const archive = await readArchive(path)
      if (archive.coordinate !== version.coordinate || archive.fingerprint !== version.fingerprint) {
        throw new MarketError('mismatch', `${version.coordinate} != ${archive.coordinate}`)
      }
      const pack = await stored.importPackage(path)
      // 复制完成前就开始的那次读取看不到它，导入后的读取可能正好并进了那一次
      if (!stored.packs.value.some(candidate => candidate.path === pack.path)) await stored.load()
      return pack
    } finally {
      // 删不掉就留给下次启动清理，不能盖住真正的结果
      await fs.fileExists(path).then(exists => (exists ? fs.deleteFile(path) : undefined)).catch(() => undefined)
    }
  }

  /** 校验要投稿的包，并照表单接受的 `.zip` 扩展名另存一份。 */
  async function prepareSubmission(sourcePath: string, repository: string): Promise<MarketSubmission> {
    const { coordinate, manifest } = await readArchive(sourcePath)
    const packages = await fetchIndex(repository, true).catch((error: unknown) => {
      // 还没发布过包的集市没有索引，不拦第一个投稿的人
      if (error instanceof MarketError && error.code === 'missing') return []
      throw error
    })
    if (packages.some(({ versions }) => versions.some(version => version.coordinate === coordinate))) {
      throw new MarketError('published', coordinate)
    }
    const submission = { coordinate, pageUrl: marketSubmissionUrl(repository, coordinate) }
    if ((await fs.getFileInfo(sourcePath)).size > MAX_ATTACHMENT_BYTES) return { ...submission, attachmentPath: null }
    const directory = await joinPath(await cacheRoot(), SUBMISSION_DIRECTORY_NAME)
    await fs.createDirectory(directory)
    const attachmentPath = await joinPath(directory, `${manifest.name}-${manifest.version}.zip`)
    await fs.copyFile(sourcePath, attachmentPath)
    return { ...submission, attachmentPath }
  }

  return { fetchIndex, downloadVersion, prepareSubmission }
}

export type MarketService = ReturnType<typeof createMarketService>

export const marketService = createMarketService()

export async function openGitHubPage(url: string): Promise<void> {
  await invoke('open_github_page', { url })
}
