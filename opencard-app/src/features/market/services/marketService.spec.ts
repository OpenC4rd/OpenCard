import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoredResourcePackage } from '../../workspace/model/storedResourcePackage'
import type { ResourcePackageManifest } from '../../workspace/model/resourcePackage'
import { digest, marketPackage } from '../marketTestData'
import { createMarketService } from './marketService'

const REPOSITORY = 'OpenC4rd/packages'
const version = marketPackage('theme', [{}]).latest
const files = new Set<string>()
const packs = ref<StoredResourcePackage[]>([])
const archive = { coordinate: version.coordinate, fingerprint: version.fingerprint }
const importPackage = vi.fn()
const load = vi.fn()
const download = vi.fn()
const fetchIndex = vi.fn()
const wait = vi.fn()
let size = 1000

function createService() {
  return createMarketService({
    fetch: fetchIndex,
    fs: {
      createDirectory: async () => undefined,
      fileExists: async path => files.has(path),
      deleteFile: async (path) => { if (!files.delete(path)) throw new Error('missing') },
      copyFile: async (_source, target) => { files.add(target) },
      getFileInfo: async () => ({ size }) as never,
    },
    download,
    readArchive: async () => ({ ...archive, manifest: { name: 'theme', version: '1.0.0' } as ResourcePackageManifest }),
    stored: { packs, load, importPackage },
    cacheRoot: async () => '/cache/market',
    joinPath: async (...segments) => segments.join('/'),
    randomUuid: () => 'id',
    wait,
  })
}
const index = (...versions: Record<string, unknown>[]) => new Response(JSON.stringify({ packages: [{
  author: 'alice', name: 'theme', versions: versions.map(over => ({
    version: '1.0.0', url: version.url, size: 1, sha256: digest(1), fingerprint: digest(1), ...over,
  })),
}] }))

beforeEach(() => {
  vi.resetAllMocks()
  files.clear()
  packs.value = []
  size = 1000
  Object.assign(archive, { coordinate: version.coordinate, fingerprint: version.fingerprint })
  download.mockImplementation(async (_version, path: string, _root, onProgress) => {
    files.add(path)
    onProgress({ receivedBytes: 500, totalBytes: null })
  })
  importPackage.mockResolvedValue({ path: '/packages/theme.ocpack', title: 'theme', ...archive })
})

describe('fetchIndex', () => {
  it('names the reason when an index cannot be used', async () => {
    const { fetchIndex: read } = createService()
    fetchIndex.mockResolvedValueOnce(new Response('', { status: 404 }))
    await expect(read(REPOSITORY)).rejects.toMatchObject({ code: 'missing' })
    expect(wait).not.toHaveBeenCalled()
    fetchIndex.mockImplementation(async () => new Response('', { status: 503 }))
    await expect(read(REPOSITORY)).rejects.toMatchObject({ code: 'unavailable' })
    fetchIndex.mockRejectedValue(new TypeError('Load failed'))
    await expect(read(REPOSITORY)).rejects.toMatchObject({ code: 'offline' })
    fetchIndex.mockResolvedValueOnce(new Response('<html>'))
    await expect(read(REPOSITORY)).rejects.toMatchObject({ code: 'unreadable' })
    fetchIndex.mockResolvedValueOnce(index({}))
    await expect(read(REPOSITORY, true)).resolves.toHaveLength(1)
    expect(fetchIndex).toHaveBeenLastCalledWith(
      'https://raw.githubusercontent.com/OpenC4rd/packages/catalog/index.json', expect.objectContaining({ cache: 'no-cache' }),
    )
  })
})

describe('fetchIndex retries', () => {
  it('reads again after a temporary failure', async () => {
    fetchIndex.mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockRejectedValueOnce(new TypeError('Load failed')).mockResolvedValueOnce(index({}))
    await expect(createService().fetchIndex(REPOSITORY)).resolves.toHaveLength(1)
    expect(wait.mock.calls).toEqual([[1000], [3000]])
  })
})

describe('downloadVersion', () => {
  it('stores a matching archive and removes the temporary file', async () => {
    const progress = vi.fn()
    await expect(createService().downloadVersion(version, progress)).resolves.toMatchObject({ path: '/packages/theme.ocpack' })
    expect(importPackage).toHaveBeenCalledWith('/cache/market/id.download')
    expect(progress).toHaveBeenCalledWith(0.5)
    expect(files.size).toBe(0)
  })

  it('reuses a stored package with the same content', async () => {
    packs.value = [{ path: '/packages/mine.ocpack', title: 'theme', ...archive }]
    await expect(createService().downloadVersion(version, vi.fn())).resolves.toMatchObject({ path: '/packages/mine.ocpack' })
    expect(download).not.toHaveBeenCalled()
  })

  it('rejects an archive that is not what the index promised', async () => {
    for (const over of [{ coordinate: 'alice/other@1.0.0' }, { fingerprint: digest(9) }]) {
      Object.assign(archive, { coordinate: version.coordinate, fingerprint: version.fingerprint }, over)
      await expect(createService().downloadVersion(version, vi.fn())).rejects.toMatchObject({ code: 'mismatch' })
    }
    expect(importPackage).not.toHaveBeenCalled()
    expect(files.size).toBe(0)
  })

  it('keeps the original error when the temporary file is already gone', async () => {
    download.mockRejectedValue(new Error('checksum'))
    await expect(createService().downloadVersion(version, vi.fn())).rejects.toThrow('checksum')
  })

  it('reads the list again when the import was missed by a scan already running', async () => {
    await createService().downloadVersion(version, vi.fn())
    expect(load).toHaveBeenCalledTimes(2)
    load.mockClear()
    importPackage.mockImplementation(async () => {
      packs.value = [{ path: '/packages/theme.ocpack', title: 'theme', ...archive }]
      return packs.value[0]
    })
    await createService().downloadVersion(version, vi.fn())
    expect(load).toHaveBeenCalledTimes(1)
  })
})

describe('prepareSubmission', () => {
  it('copies the package as a zip, also for a market without an index yet', async () => {
    fetchIndex.mockResolvedValue(new Response('', { status: 404 }))
    await expect(createService().prepareSubmission('/mine.ocpack', REPOSITORY)).resolves.toMatchObject({
      coordinate: 'alice/theme@1.0.0', attachmentPath: '/cache/market/submit/theme-1.0.0.zip',
    })
    expect(files).toContain('/cache/market/submit/theme-1.0.0.zip')
  })

  it('refuses a published version and stops when the index cannot be checked', async () => {
    fetchIndex.mockResolvedValueOnce(index({ version: '2.0.0' }, {}))
    await expect(createService().prepareSubmission('/mine.ocpack', REPOSITORY)).rejects.toMatchObject({ code: 'published' })
    fetchIndex.mockRejectedValue(new TypeError('Load failed'))
    await expect(createService().prepareSubmission('/mine.ocpack', REPOSITORY)).rejects.toMatchObject({ code: 'offline' })
  })

  it('prepares no attachment above the upload limit', async () => {
    size = 25 * 1024 * 1024 + 1
    fetchIndex.mockResolvedValue(index({ version: '0.9.0' }))
    await expect(createService().prepareSubmission('/mine.ocpack', REPOSITORY)).resolves.toMatchObject({ attachmentPath: null })
    expect(files.size).toBe(0)
  })
})
