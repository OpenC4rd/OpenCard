/** 文件树拖放的去向。悬停提示和真正的移动、复制都从这里取，说的和做的才一致。 */
import { getPathBasename, getPathDirectory, normalizePath } from '../../../shared/model/filePath'
import type { OcNodeLanding, OcNodeMoveEvent } from '../../../shared/ui/node/node.types'
import { isProjectInternalRelativePath } from '../model/projectStructure'
import { isSameOrDescendantIdentity, pathIdentity } from './copyIntoDirectory'

export type ProjectEntryDropPlan = {
  directory: string
  moves: { from: string; to: string }[]
}

/** `managed`：受管的 `.opencard`；`self`：放进自己里面；`same`：已经在那个文件夹里。 */
export type ProjectEntryDropRefusal = 'managed' | 'self' | 'same'

type ProjectEntries = {
  root: string
  isDirectory: (path: string) => boolean
}

/** 文件夹收进自己，文件（含它的上下边缘）收进它所在的文件夹，空白处收进项目根；受管的 `.opencard` 不收。 */
export function resolveDropDirectory({ root, isDirectory }: ProjectEntries, { targetKey, position }: OcNodeLanding): string | null {
  const projectRoot = normalizePath(root)
  if (!projectRoot) return null
  if (targetKey === null) return position === 'inside' ? projectRoot : null
  const target = normalizePath(targetKey)
  if (pathIdentity(target) === pathIdentity(projectRoot) || !isSameOrDescendantIdentity(target, projectRoot)) return null
  if (isManaged(projectRoot, target)) return null
  return position === 'inside' && isDirectory(target) ? target : getPathDirectory(target) || projectRoot
}

/** 不能放时返回原因；外部文件拖入没有 `keys`，只看去向。 */
export function planProjectEntryDrop(entries: ProjectEntries, move: OcNodeMoveEvent): ProjectEntryDropPlan | ProjectEntryDropRefusal {
  const directory = resolveDropDirectory(entries, move)
  if (!directory) return 'managed'
  const root = normalizePath(entries.root)
  const sources = move.keys.map(normalizePath).filter(path => !isManaged(root, path))
  if (move.keys.length > 0 && sources.length === 0) return 'managed'
  // 不能放进自己里面；选中文件夹又选中里面的东西时，跟着文件夹走。
  if (sources.some(path => isSameOrDescendantIdentity(directory, path))) return 'self'
  const moves = sources
    .filter(path => !sources.some(other => other !== path && isSameOrDescendantIdentity(path, other)))
    .filter(path => pathIdentity(getPathDirectory(path)) !== pathIdentity(directory))
    .map(from => ({ from, to: `${directory}/${getPathBasename(from)}` }))
  return move.keys.length > 0 && moves.length === 0 ? 'same' : { directory, moves }
}

function isManaged(root: string, path: string): boolean {
  return isProjectInternalRelativePath(path.slice(root.length + 1))
}
