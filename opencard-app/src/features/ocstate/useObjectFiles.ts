/**
 * 项目里的物体文件夹（`.ocobject`）：列出全部给物体库，读出定义给牌桌。
 * 文件变了只重读受影响的那几个；图片地址带着读取编号，重新导出后会换成新图。
 */
import { onScopeDispose, shallowRef, watch } from 'vue'
import { convertFileSrc } from '@tauri-apps/api/core'
import type { OcstateObject } from '../../entities/ocstate/ocstate'
import { OBJECT_FILE_NAME, OBJECT_FOLDER_SUFFIX, readOcobject, type OcobjectFile } from '../../entities/ocstate/ocobject'
import { getPathBasename, normalizePath, resolveRelativePath } from '../../shared/model/filePath'
import { taskScheduler } from '../../utils/taskScheduler'
import { projectChangePaths } from '../workspace/model/projectFileChange'
import { relativizeResourcePath } from '../workspace/model/scopedResourcePath'
import { fileSystemService } from '../workspace/services/fileSystemService'
import { useProjectStore } from '../workspace/store/projectStore'

export interface ObjectFile extends OcobjectFile {
  /** 文件夹的绝对路径。 */
  folder: string
  /** 牌桌里引用它时写的路径；文件夹名里有引用不支持的字符时为 null。 */
  reference: string | null
  /** 界面上显示的物体名：文件夹名去掉后缀。 */
  name: string
}

/** 导出一批物体会连着写很多文件，等它安静下来再一起重读。 */
const REFRESH_DELAY_MS = 200
let instances = 0
let reads = 0

export const isObjectFolder = (path: string): boolean => path.toLowerCase().endsWith(OBJECT_FOLDER_SUFFIX)
/** 路径或引用里的物体名。 */
export const objectNameOf = (path: string): string => {
  const name = getPathBasename(path)
  return isObjectFolder(name) ? name.slice(0, -OBJECT_FOLDER_SUFFIX.length) : name
}

/** 定义里的图片路径换成能直接显示的地址。 */
export function withImageSources<T extends OcstateObject>(object: T, source: (image: string) => string): T {
  const faces = Object.entries(object.faces ?? {})
    .map(([name, face]) => [name, face?.image ? { ...face, image: source(face.image) } : face])
  return { ...object, faces: Object.fromEntries(faces) }
}

/** 图片是磁盘上的绝对路径；读不出来时返回 null。 */
export async function readObjectFolder(folder: string, projectRoot: string): Promise<ObjectFile | null> {
  const text = await fileSystemService.readFile(`${folder}/${OBJECT_FILE_NAME}`).catch(() => '')
  const object = readOcobject(text)
  if (!object) return null
  const reference = relativizeResourcePath({ scopeRootPath: projectRoot, projectRootPath: projectRoot, targetPath: folder })
  return {
    ...withImageSources(object, image => resolveRelativePath(folder, image)),
    folder, reference: reference.ok ? reference.value : null, name: objectNameOf(folder),
  }
}

async function readDisplayObject(folder: string, projectRoot: string): Promise<ObjectFile | null> {
  const object = await readObjectFolder(folder, projectRoot)
  const revision = ++reads
  return object && withImageSources(object, image => `${convertFileSrc(image)}?oc-revision=${revision}`)
}

/** `used` 是牌桌引用到的文件夹（绝对路径），可以在资源包里；物体库只列项目里的。 */
export function useObjectFiles(used: () => readonly string[]) {
  const store = useProjectStore()
  const files = shallowRef<ReadonlyMap<string, ObjectFile | null>>(new Map())
  const library = shallowRef<readonly string[]>([])
  const stale = new Set<string>()
  const refreshKey = `ocstate-objects-${++instances}`
  const controller = new AbortController()
  let queue = Promise.resolve()
  let rescan = false

  async function scan(): Promise<string[]> {
    const root = store.projectPath.value
    if (!root) return []
    const entries = await fileSystemService.readDirectoryEntries(root, Number.POSITIVE_INFINITY, '', {
      signal: controller.signal, skipDirectory: path => isObjectFolder(path) || getPathBasename(path).startsWith('.'),
    })
    return entries.filter(entry => entry.isDirectory && isObjectFolder(entry.name)).map(entry => `${root}/${entry.name}`)
  }

  /** 排队执行：后读到的不会被先读到的盖掉。读完之前一直用旧的，画面不会闪。 */
  function update(scanning: boolean): void {
    queue = queue.then(async () => {
      if (scanning) library.value = await scan()
      const next = new Map(files.value)
      const changed = [...stale].filter(folder => next.delete(folder))
      stale.clear()
      const missing = [...new Set([...library.value, ...used()])].filter(folder => !next.has(folder))
      if (!missing.length && !changed.length) return
      const root = store.projectPath.value
      const read = await Promise.all(missing.map(async folder => [folder, await readDisplayObject(folder, root)] as const))
      if (controller.signal.aborted) return
      for (const [folder, file] of read) next.set(folder, file)
      files.value = next
    }).catch((error: unknown) => { if (!controller.signal.aborted) console.error('[ocstate] 读取物体失败', error) })
  }

  watch(used, () => update(false), { immediate: true })
  update(true)
  watch(store.fileChanges, (changes) => {
    for (const path of projectChangePaths(changes)) {
      const segments = normalizePath(path).split('/')
      const depth = segments.findIndex(isObjectFolder)
      if (depth >= 0) stale.add(segments.slice(0, depth + 1).join('/'))
      // 上级文件夹被删掉、改名或放回来时，只会收到它自己的路径
      else for (const folder of files.value.keys()) if (folder.startsWith(`${segments.join('/')}/`)) stale.add(folder)
    }
    // 只改内容（比如牌桌自己保存）不会多出或少掉文件夹，不用重新扫一遍项目
    rescan ||= changes.some(change => change.kind !== 'content')
    if (rescan || stale.size) taskScheduler.schedule(refreshKey, REFRESH_DELAY_MS, () => {
      update(rescan)
      rescan = false
    })
  })
  onScopeDispose(() => {
    controller.abort()
    taskScheduler.cancel(refreshKey)
  })

  /** `files`：读过的文件夹，读不出来的是 null，还没读到的不在里面。`library`：项目里所有的物体文件夹。 */
  return { files, library }
}
