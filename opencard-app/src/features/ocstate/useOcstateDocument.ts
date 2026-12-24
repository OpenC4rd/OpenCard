/** 打开着的牌桌：读出文件、把引用换成物体定义、算出场景；所有改动都从 `commit` 写回去，一次一步撤销。 */
import { computed } from 'vue'
import { convertFileSrc } from '@tauri-apps/api/core'
import { ownEntry, readOcstate, type OcstateDocument, type OcstateFile } from '../../entities/ocstate/ocstate'
import { applyOcstateOps, type OcstateOpResult } from '../../entities/ocstate/ocstateOps'
import { buildOcstateScene } from '../../entities/ocstate/ocstateScene'
import { getPathDirectory, resolveRelativePath } from '../../shared/model/filePath'
import { createAvailableKey } from '../../shared/model/keySlug'
import type { EditorSession } from '../editor-runtime/session/editorSession'
import { useProjectStore } from '../workspace/store/projectStore'
import type { OcstateEdit } from './ocstateBoard'
import { placeScene } from './ocstateGeometry'
import { objectNameOf, useObjectFiles, withImageSources, type ObjectFile } from './useObjectFiles'

const usedObjects = (file: OcstateFile) => new Set(Object.values(file.entities).map(entity => entity.object))

export function useOcstateDocument(session: () => EditorSession) {
  const store = useProjectStore()
  const read = computed(() => readOcstate(session().state.draftContent ?? ''))
  const file = computed(() => (read.value.ok ? read.value.file : null))
  /** 引用从项目根算起，项目外的文件用不了。 */
  const inProject = computed(() => session().state.resourceKind !== 'external' && Boolean(store.projectPath.value))

  function folderOf(reference: string): string | null {
    if (!inProject.value) return null
    try {
      return store.resolveResourcePathFromFile(session().state.path ?? '', reference)
    } catch {
      return null
    }
  }
  const usedFolders = computed(() => Object.values(file.value?.objects ?? {})
    .flatMap(value => (typeof value === 'string' ? folderOf(value) ?? [] : [])))
  const { files, library } = useObjectFiles(() => usedFolders.value)

  /** 引用换成定义，图片换成能直接显示的地址；读不出来的不放进去，由场景画成占位框。`entities` 还是原来那一份。 */
  function resolve(source: OcstateFile): OcstateDocument {
    const directory = getPathDirectory(session().state.path ?? '')
    return { ...source, objects: Object.fromEntries(Object.entries(source.objects).flatMap(([key, value]) => {
      const object = typeof value === 'string'
        ? files.value.get(folderOf(value) ?? '')
        : withImageSources(value, image => convertFileSrc(resolveRelativePath(directory, image)))
      return object ? [[key, object]] : []
    })) }
  }

  const document = computed(() => (file.value ? resolve(file.value) : null))
  const scene = computed(() => (document.value ? buildOcstateScene(document.value) : null))
  const table = computed(() => (scene.value?.root ? placeScene(scene.value.root) : null))

  /** 引用到的物体都读过一遍了；在这之前不画，免得先闪一下占位框。 */
  const ready = computed(() => usedFolders.value.every(folder => files.value.has(folder)))

  /** 引用写的路径；内嵌的定义没有。 */
  function referenceOf(key: string | undefined): string | null {
    const value = ownEntry(file.value?.objects, key)
    return typeof value === 'string' ? value : null
  }
  /** 界面上显示的物体名：引用的是文件夹名，内嵌的就是它的键。 */
  const objectName = (key: string | undefined): string => objectNameOf(referenceOf(key) ?? key ?? '?')
  function objectFile(key: string | undefined): ObjectFile | null {
    const reference = referenceOf(key)
    return (reference && files.value.get(folderOf(reference) ?? '')) || null
  }

  /** 这些物体在牌桌里用哪个键；没登记过的起一个，写进 `references` 随改动一起提交。 */
  function register(objects: Iterable<ObjectFile>): { keys: ReadonlyMap<string, string>; references: Record<string, string> } {
    const keys = new Map<string, string>()
    const references: Record<string, string> = {}
    const known = file.value?.objects ?? {}
    for (const [key, value] of Object.entries(known)) if (typeof value === 'string') keys.set(folderOf(value) ?? '', key)
    for (const { folder, name, reference } of objects) {
      if (keys.has(folder) || !reference) continue
      const key = createAvailableKey(name.replace(/[._]+/g, '-'), [...Object.keys(known), ...Object.keys(references)], 'object')
      references[key] = reference
      keys.set(folder, key)
    }
    return { keys, references }
  }

  /** 有一条不合法就整次作废，返回原因。 */
  function commit({ label, ops, references, merge }: OcstateEdit): OcstateOpResult {
    const current = readOcstate(session().state.draftContent ?? '')
    if (!current.ok) return { ok: true }
    const before = JSON.stringify(current.file)
    const used = usedObjects(current.file)
    Object.assign(current.file.objects, references)
    const result = applyOcstateOps(resolve(current.file), ops)
    if (!result.ok) return result
    // 引用不再有实物用就跟着清掉；内嵌的定义删了找不回来，留着
    const left = usedObjects(current.file)
    for (const key of used) {
      if (key !== undefined && !left.has(key) && typeof current.file.objects[key] === 'string') delete current.file.objects[key]
    }
    if (JSON.stringify(current.file) !== before) {
      session().updateContent(`${JSON.stringify(current.file, null, 2)}\n`,
        merge ? { mode: 'debounced', merge, label } : { mode: 'immediate', label })
    }
    return result
  }

  return {
    read, document, scene, table, ready, inProject, files, library,
    /** 项目里的所有物体；只在物体文件变了时才变，改牌桌不会牵动它。 */
    projectObjects: computed(() => library.value.flatMap(folder => files.value.get(folder) ?? [])),
    referenceOf, objectName, objectFile, register, commit,
  }
}
