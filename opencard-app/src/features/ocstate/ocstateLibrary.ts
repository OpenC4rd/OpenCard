/**
 * 物体库的树：项目里所有的物体，按来源文档分组；没有来源的按所在文件夹分组。
 * 物体的键是文件夹的绝对路径（和应用文件树一致），分组的键以 `group:` 开头，都不会和实物的 id 撞。
 */
import { getPathBasename, getPathDirectory } from '../../shared/model/filePath'
import type { OcNode, OcNodeAction, OcNodeCollection, OcNodeKey } from '../../shared/ui/node/node.types'
import type { OcVisual } from '../../shared/ui/visual/visual.types'
import { resolveEntryIcon } from '../workspace/model/fileTypes'
import type { ObjectFile } from './useObjectFiles'

const GROUP_PREFIX = 'group:'

/** 和文件树里一样的图标。 */
function entryIcon(path: string, isDirectory: boolean): OcVisual {
  const { icon, tone } = resolveEntryIcon(path, isDirectory)
  return { type: 'icon', icon, iconTone: tone }
}

interface ObjectLibraryActions {
  /** 来源改过的物体，行尾一直留着的刷新按钮；没改过返回空。 */
  staleAction: (object: ObjectFile) => OcNodeAction | null
  /** 键可以是物体，也可以是一整组。 */
  contextActions: (key: OcNodeKey) => OcNode['contextActions']
}

export function buildObjectLibrary(objects: readonly ObjectFile[], actions: ObjectLibraryActions): OcNodeCollection {
  const items = new Map<OcNodeKey, OcNode>()
  const children = new Map<OcNodeKey, OcNodeKey[]>()
  for (const object of objects) {
    const origin = object.source?.document ?? getPathDirectory(object.folder)
    const group = `${GROUP_PREFIX}${origin}`
    if (!children.has(group)) {
      children.set(group, [])
      items.set(group, {
        label: getPathBasename(origin).replace(/\.ocdocument$/i, ''),
        visual: entryIcon(origin, !object.source),
        draggable: true,
        contextActions: actions.contextActions(group),
      })
    }
    children.get(group)!.push(object.folder)
    const image = Object.values(object.faces ?? {})[0]?.image
    items.set(object.folder, {
      label: object.name,
      visual: image ? { type: 'image', src: image, fit: 'contain' } : entryIcon(object.folder, true),
      draggable: true,
      tail: [
        ...(object.amount === 1 ? [] : [`×${object.amount}`]),
        ...[actions.staleAction(object) ?? []].flat(),
      ],
      contextActions: actions.contextActions(object.folder),
    })
  }
  const labelOf = (key: OcNodeKey) => items.get(key)!.label
  const byLabel = (left: OcNodeKey, right: OcNodeKey) => labelOf(left).localeCompare(labelOf(right), undefined, { numeric: true })
  for (const keys of children.values()) keys.sort(byLabel)
  return { rootKeys: [...children.keys()].sort(byLabel), items, children }
}

/** 这些键是哪些物体，按库里的顺序；一组就是组里全部。 */
export function objectsForKeys(
  keys: readonly OcNodeKey[],
  library: OcNodeCollection,
  find: (folder: string) => ObjectFile | null | undefined,
): ObjectFile[] {
  const wanted = new Set(keys)
  return library.rootKeys.flatMap(group => (library.children.get(group) ?? [])
    .filter(folder => wanted.has(group) || wanted.has(folder)).flatMap(folder => find(folder) ?? []))
}

/** 拖着这些键要放下几个：单独拖一个物体就是一个；拖一组或多选时，每种按它的数量算。 */
export function piecesForKeys(keys: readonly OcNodeKey[], objects: readonly ObjectFile[]): ObjectFile[] {
  const single = keys.length === 1 && !keys[0].startsWith(GROUP_PREFIX)
  return single ? [...objects] : objects.flatMap(object => Array.from({ length: object.amount }, () => object))
}
