/** 文件候选：每个作用域一棵目录树，展开到哪读到哪；筛选前读完全部。 */
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import {
  getPathBasename,
  matchesFilePathFilter,
  normalizePath,
  type FilePathDirectoryEntry,
  type FilePathFilter,
  type FilePathScope,
} from '../../../model/filePath'
import type { OcNode, OcNodeCollection, OcNodeKey } from '../../node/node.types'
import type { PickerSource } from './pickerSource'

const SEP = '::'
/** 筛选时每读这么多个文件夹刷新一次结果。 */
const PUBLISH_EVERY = 32

const scopeNodeKey = (scopeKey: string) => `scope${SEP}${scopeKey}`
const entryNodeKey = (scopeKey: string, path: string, isDirectory: boolean) =>
  [isDirectory ? 'dir' : 'file', scopeKey, path].join(SEP)
const directoryKey = (scopeKey: string, directory: string) => `${scopeKey}${SEP}${directory}`

function joinRelativePath(parent: string, childName: string): string {
  const child = normalizePath(childName)
  return !parent || child === parent || child.startsWith(`${parent}/`) ? child : `${parent}/${child}`
}

export function useFilePickerSource(options: {
  scopes: () => readonly FilePathScope[]
  /** 起始子目录，默认从作用域根目录开始。 */
  root?: () => string | undefined
  filter: () => FilePathFilter | undefined
  resolveThumbnail?: (reference: string) => string | null
  /** 不列出导出目录里的成品；已选的值就在里面时照常列出。 */
  hideOutput?: { value: () => string }
}): PickerSource {
  type Directories = ReadonlyMap<string, readonly FilePathDirectoryEntry[]>
  const directories = shallowRef<Directories>(new Map())
  const requests = new Map<string, Promise<readonly FilePathDirectoryEntry[]>>()
  const root = computed(() => normalizePath(options.root?.() ?? ''))
  let generation = 0
  let everything: Promise<void> | null = null

  /** 之后都重新读盘；还在路上的旧结果作废。 */
  function invalidate(): void {
    generation += 1
    requests.clear()
    everything = null
  }
  onScopeDispose(invalidate)

  // 编辑文档会换一批作用域对象：已经列出来的目录原样重读，打开着的弹层不会清空。
  watch([options.scopes, root], ([scopes]) => {
    invalidate()
    for (const key of directories.value.keys()) {
      const scope = scopes.find(candidate => key.startsWith(`${candidate.key}${SEP}`))
      if (scope) void load(scope, key.slice(scope.key.length + SEP.length))
    }
  })

  /** 读取失败按空目录处理；同一目录只读一次。 */
  function read(scope: FilePathScope, directory: string): Promise<readonly FilePathDirectoryEntry[]> {
    const key = directoryKey(scope.key, directory)
    const request = requests.get(key) ?? scope.readDirectory(directory).catch(() => [])
    requests.set(key, request)
    return request
  }

  async function load(scope: FilePathScope, directory: string): Promise<void> {
    const owner = generation
    const entries = await read(scope, directory)
    const key = directoryKey(scope.key, directory)
    if (owner === generation) directories.value = new Map(directories.value).set(key, entries)
  }

  function isHidden(scope: FilePathScope, path: string): boolean {
    return Boolean(options.hideOutput && scope.outputDirectory === path
      && !options.hideOutput.value().startsWith(`${scope.prefix}${path}/`))
  }

  async function readEverything(): Promise<void> {
    const owner = generation
    const loaded = new Map(directories.value)
    const queue = options.scopes().map(scope => ({ scope, directory: root.value }))
    for (let visited = 1; queue.length > 0; visited += 1) {
      const { scope, directory } = queue.shift()!
      const entries = await read(scope, directory)
      if (owner !== generation) return
      loaded.set(directoryKey(scope.key, directory), entries)
      for (const entry of entries) {
        const path = joinRelativePath(directory, entry.name)
        if (entry.isDirectory && path && path !== directory && !isHidden(scope, path)) queue.push({ scope, directory: path })
      }
      if (visited % PUBLISH_EVERY === 0 || queue.length === 0) directories.value = new Map([...directories.value, ...loaded])
    }
  }

  const data = computed<OcNodeCollection>(() => {
    const items = new Map<OcNodeKey, OcNode>()
    const children = new Map<OcNodeKey, readonly OcNodeKey[]>()
    const addDirectory = (scope: FilePathScope, directory: string, parentKey: OcNodeKey): void => {
      const entries = directories.value.get(directoryKey(scope.key, directory))
      if (!entries) return
      children.set(parentKey, entries
        .map(entry => {
          const path = joinRelativePath(directory, entry.name)
          return { entry, path, label: entry.label ?? getPathBasename(path), isDirectory: Boolean(entry.isDirectory) }
        })
        .filter(({ path, isDirectory }) => path && path !== directory && !isHidden(scope, path)
          && (isDirectory || matchesFilePathFilter({ name: path }, options.filter())))
        .sort((left, right) => Number(right.isDirectory) - Number(left.isDirectory)
          || left.label.localeCompare(right.label, undefined, { sensitivity: 'base' }))
        .map(({ entry, path, label, isDirectory }) => {
          const key = entryNodeKey(scope.key, path, isDirectory)
          items.set(key, {
            label,
            // 用到这一行时才取缩略图：筛选会把整个项目的文件都放进来。
            get visual() {
              const src = isDirectory ? null : options.resolveThumbnail?.(`${scope.prefix}${path}`)
              if (src) return { type: 'image' as const, src, label }
              return { type: 'icon' as const, icon: entry.icon ?? (isDirectory ? 'mdiFolder' : 'mdiFileOutline') }
            },
            ...(isDirectory ? { expandable: directories.value.get(directoryKey(scope.key, path))?.length !== 0 } : {}),
          })
          if (isDirectory) addDirectory(scope, path, key)
          return key
        }))
    }
    const rootKeys = options.scopes().map(scope => {
      const key = scopeNodeKey(scope.key)
      items.set(key, { label: scope.label, visual: { type: 'icon', icon: scope.prefix ? 'mdiPackageVariantClosed' : 'mdiFolder' } })
      addDirectory(scope, root.value, key)
      return key
    })
    return { rootKeys, items, children }
  })

  function locate(value: string): { scope: FilePathScope; path: string } | null {
    const scope = options.scopes().find(({ prefix }) => prefix ? value.startsWith(prefix) : !value.includes('#'))
    return scope && value ? { scope, path: normalizePath(value.slice(scope.prefix.length)) } : null
  }

  function parse(key: OcNodeKey): { scope: FilePathScope; path: string; isDirectory: boolean } | null {
    const [kind, scopeKey, ...path] = key.split(SEP)
    const scope = options.scopes().find(candidate => candidate.key === scopeKey)
    return scope && (kind === 'dir' || kind === 'file') ? { scope, path: path.join(SEP), isDirectory: kind === 'dir' } : null
  }

  return {
    get data() { return data.value },
    selectedKeys(value) {
      const target = locate(value)
      return target
        ? [false, true].map(isDirectory => entryNodeKey(target.scope.key, target.path, isDirectory))
          .filter(key => data.value.items.has(key))
        : []
    },
    valueOf(key) {
      const target = parse(key)
      return target && matchesFilePathFilter({ name: target.path, isDirectory: target.isDirectory }, options.filter())
        ? `${target.scope.prefix}${target.path}` : null
    },
    expand(key) {
      const target = parse(key)
      if (target?.isDirectory) void load(target.scope, target.path)
    },
    async reveal(value) {
      invalidate()
      directories.value = new Map()
      const opened: OcNodeKey[] = []
      const pending = options.scopes().map(scope => load(scope, root.value))
      const target = locate(value)
      for (let end = target?.path.indexOf('/') ?? -1; target && end >= 0; end = target.path.indexOf('/', end + 1)) {
        const directory = target.path.slice(0, end)
        opened.push(entryNodeKey(target.scope.key, directory, true))
        pending.push(load(target.scope, directory))
      }
      await Promise.all(pending)
      return opened
    },
    loadAll: () => everything ??= readEverything(),
  }
}
