/**
 * 模块说明：
 * - 封装 Tauri 文件系统 API 提供统一文件服务接口
 * 职责边界：
 * - 只负责 IO 适配 不处理路径合法性业务规则
 */
import { open, save } from '@tauri-apps/plugin-dialog'
import {
  readTextFile,
  writeTextFile,
  readFile as readBinaryFile,
  writeFile as writeBinaryFile,
  readDir,
  mkdir,
  remove,
  rename,
  copyFile,
  exists,
  lstat,
  type DirEntry,
  type FileInfo,
} from '@tauri-apps/plugin-fs'
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { taskScheduler } from '../../../utils/taskScheduler'

/**
 * Directory-walk cost for the last measurement window. A recursive walk issues one directory read
 * per directory and the recursion itself runs here rather than in Rust, so "how many reads and how
 * long" is the difference between a slow disk and a slow walk.
 */
type DirectoryWalkMetrics = { reads: number, entries: number, totalMs: number, worstMs: number, worstPath: string }

const directoryWalkMetrics: DirectoryWalkMetrics = { reads: 0, entries: 0, totalMs: 0, worstMs: 0, worstPath: '' }

/** Reads and resets the directory-walk counters, so a caller can measure just its own window. */
export function takeDirectoryWalkMetrics(): DirectoryWalkMetrics {
  const taken = { ...directoryWalkMetrics }
  directoryWalkMetrics.reads = 0
  directoryWalkMetrics.entries = 0
  directoryWalkMetrics.totalMs = 0
  directoryWalkMetrics.worstMs = 0
  directoryWalkMetrics.worstPath = ''
  return taken
}

/** 项目目录里的一项。文件夹可以带上里面有几项：普通的和点开头的分开数，数到 100 为止；读不了时没有。 */
export type ProjectDirectoryEntry = DirEntry & { visibleChildren?: number, hiddenChildren?: number }

/**
 * Caller-supplied recursion policy: a directory whose project-relative path satisfies
 * `skipDirectory` is still listed, but its own children are not read. That lets a caller keep a
 * directory visible while refusing to walk a subtree it has no use for.
 */
interface ReadDirectoryEntriesOptions {
  skipDirectory?: (relativePath: string) => boolean
  /** 顺便数一下列出来的每个文件夹里有几项。 */
  countChildren?: boolean
  signal?: AbortSignal
}

export interface FileSystemService {
  openProject(title: string): Promise<string | null>
  pickDirectory(title: string): Promise<string | null>
  pickFile(options: {
    title: string
    fileTypeName: string
    extensions?: string[]
    defaultPath?: string
  }): Promise<string | null>
  pickFiles?(options: {
    title: string
    fileTypeName: string
    extensions: string[]
    defaultPath?: string
  }): Promise<string[]>
  pickSavePath(options: {
    defaultPath: string
    fileTypeName?: string
    extensions?: string[]
    title?: string
  }): Promise<string | null>
  readFile(path: string): Promise<string>
  writeFile(path: string, content: string): Promise<void>
  readBinaryFile(path: string): Promise<Uint8Array>
  writeBinaryFile(path: string, content: Uint8Array): Promise<void>
  copyFile(sourcePath: string, targetPath: string): Promise<void>
  deleteFile(path: string): Promise<void>
  trashFile(path: string): Promise<void>
  renameFile(oldPath: string, newPath: string): Promise<void>
  revealInFileManager(path: string): Promise<void>
  openWithDefaultApp(path: string): Promise<void>
  /** 本地文件的可显示地址：只拼地址，不读文件。 */
  toAssetSrc(path: string): string
  fileExists(path: string): Promise<boolean>
  getFileInfo(path: string): Promise<FileInfo>
  readDirectory(path: string, recursive?: boolean): Promise<DirEntry[]>
  readDirectoryEntries(
    path: string,
    depth?: number,
    basePath?: string,
    options?: ReadDirectoryEntriesOptions,
  ): Promise<ProjectDirectoryEntry[]>
  createDirectory(path: string): Promise<void>
  startWatching(path: string): Promise<string>
  stopWatching(id: string): Promise<void>
}

/** macOS 在 exFAT 这类磁盘上给每个文件配的 `._` 伴生文件，不是用户的内容。 */
const isCompanionFile = (name: string) => name.startsWith('._')

class FileSystemServiceImpl implements FileSystemService {
  async openProject(title: string): Promise<string | null> {
    return await this.pickDirectory(title)
  }

  async pickDirectory(title: string): Promise<string | null> {
    const selected = await open({
      directory: true,
      multiple: false,
      title,
    })

    return selected as string | null
  }

  async pickFile(options: {
    title: string
    fileTypeName: string
    extensions?: string[]
    defaultPath?: string
  }): Promise<string | null> {
    const selected = await open({
      directory: false,
      multiple: false,
      title: options.title,
      defaultPath: options.defaultPath,
      filters: options.extensions?.length ? [{ name: options.fileTypeName, extensions: options.extensions }] : undefined,
    })
    return selected as string | null
  }

  async pickFiles(options: {
    title: string
    fileTypeName: string
    extensions: string[]
    defaultPath?: string
  }): Promise<string[]> {
    const selected = await open({
      directory: false,
      multiple: true,
      title: options.title,
      defaultPath: options.defaultPath,
      filters: [{ name: options.fileTypeName, extensions: options.extensions }],
    })
    return Array.isArray(selected) ? selected : selected ? [selected] : []
  }

  async readFile(path: string): Promise<string> {
    return await readTextFile(path)
  }

  async pickSavePath(options: {
    defaultPath: string
    fileTypeName?: string
    extensions?: string[]
    title?: string
  }): Promise<string | null> {
    const selected = await save({
      defaultPath: options.defaultPath,
      title: options.title,
      filters: options.extensions && options.extensions.length > 0
        ? [{ name: options.fileTypeName ?? 'File', extensions: options.extensions }]
        : undefined,
    })

    return selected as string | null
  }

  async writeFile(path: string, content: string): Promise<void> {
    await writeTextFile(path, content)
  }

  async readBinaryFile(path: string): Promise<Uint8Array> {
    return await readBinaryFile(path)
  }

  async writeBinaryFile(path: string, content: Uint8Array): Promise<void> {
    await writeBinaryFile(path, content)
  }

  async copyFile(sourcePath: string, targetPath: string): Promise<void> {
    await copyFile(sourcePath, targetPath)
  }

  async deleteFile(path: string): Promise<void> {
    await remove(path, { recursive: true })
  }

  toAssetSrc(path: string): string {
    return convertFileSrc(path)
  }

  async trashFile(path: string): Promise<void> {
    await invoke('trash_path', { path })
  }

  async renameFile(oldPath: string, newPath: string): Promise<void> {
    await rename(oldPath, newPath)
  }

  async revealInFileManager(path: string): Promise<void> {
    await invoke('reveal_path', { path })
  }

  async openWithDefaultApp(path: string): Promise<void> {
    await invoke('open_path', { path })
  }

  async fileExists(path: string): Promise<boolean> {
    return await exists(path)
  }

  async getFileInfo(path: string): Promise<FileInfo> {
    return await lstat(path)
  }

  async readDirectory(path: string, recursive: boolean = false): Promise<DirEntry[]> {
    if (!recursive) {
      return (await readDir(path)).filter(entry => !isCompanionFile(entry.name))
    }

    return await this.readDirectoryEntries(path, Number.POSITIVE_INFINITY)
  }

  async readDirectoryEntries(
    path: string,
    depth: number = 1,
    basePath: string = '',
    options: ReadDirectoryEntriesOptions = {},
  ): Promise<ProjectDirectoryEntry[]> {
    const maxDepth = Number.isFinite(depth) ? Math.max(1, Math.floor(depth)) : Number.POSITIVE_INFINITY
    const result: ProjectDirectoryEntry[] = []

    async function readRecursive(dirPath: string, currentBasePath: string, currentDepth: number) {
      const readStartedAt = performance.now()
      options.signal?.throwIfAborted()
      const entries: ProjectDirectoryEntry[] = []
      if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
        const requestId = crypto.randomUUID()
        const cancel = () => { void invoke('cancel_project_directory', { requestId }).catch(() => {}) }
        options.signal?.addEventListener('abort', cancel, { once: true })
        try {
          while (true) {
            options.signal?.throwIfAborted()
            const batch = await invoke<{ entries: ProjectDirectoryEntry[]; done: boolean }>('read_project_directory', {
              path: dirPath, requestId, countChildren: options.countChildren ?? false,
            })
            options.signal?.throwIfAborted()
            entries.push(...batch.entries.filter(entry => !isCompanionFile(entry.name)))
            if (batch.done) break
            await taskScheduler.yieldToUi(options.signal)
          }
        } finally {
          options.signal?.removeEventListener('abort', cancel)
          await invoke('cancel_project_directory', { requestId })
        }
      } else await taskScheduler.forEach(await fileSystemService.readDirectory(dirPath), entry => entries.push(entry), options.signal)
      options.signal?.throwIfAborted()
      const readMs = performance.now() - readStartedAt
      directoryWalkMetrics.reads += 1
      directoryWalkMetrics.entries += entries.length
      directoryWalkMetrics.totalMs += readMs
      if (readMs > directoryWalkMetrics.worstMs) {
        directoryWalkMetrics.worstMs = readMs
        directoryWalkMetrics.worstPath = dirPath
      }

      let processed = 0
      for (const entry of entries) {
        options.signal?.throwIfAborted()
        const relativePath = currentBasePath ? `${currentBasePath}/${entry.name}` : entry.name
        result.push({
          ...entry,
          name: relativePath,
        })

        if (entry.isDirectory && !entry.isSymlink && currentDepth < maxDepth
          && !options.skipDirectory?.(relativePath)) {
          const fullPath = `${dirPath}/${entry.name}`
          await readRecursive(fullPath, relativePath, currentDepth + 1)
        }
        if (++processed % 256 === 0) await taskScheduler.yieldToUi(options.signal)
      }
    }

    await readRecursive(path, basePath, 1)
    return result
  }

  async createDirectory(path: string): Promise<void> {
    await mkdir(path, { recursive: true })
  }

  async startWatching(path: string): Promise<string> {
    return await invoke('watch_directory', { path })
  }

  async stopWatching(id: string): Promise<void> {
    await invoke('stop_watching', { id })
  }
}

export const fileSystemService = new FileSystemServiceImpl()
