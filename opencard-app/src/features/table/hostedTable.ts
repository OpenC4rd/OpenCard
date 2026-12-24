/** 把项目里的一份牌桌文件变成能交给主机的样子：引用换成定义，图片写成磁盘上的绝对路径。 */
import type { OcstateDocument, OcstateFile, OcstateObject } from '../../entities/ocstate/ocstate'
import { buildOcstateScene } from '../../entities/ocstate/ocstateScene'
import { getPathDirectory, isSameOrDescendantPath, resolveRelativePath } from '../../shared/model/filePath'
import { readObjectFolder, withImageSources, type ObjectFile } from '../ocstate/useObjectFiles'
import type { useProjectStore } from '../workspace/store/projectStore'

export interface HostedTable {
  state: OcstateDocument
  /** 来自物体文件夹的物体，按牌桌里的键。 */
  objects: ReadonlyMap<string, ObjectFile>
  /** 用到的文件夹（读不出来的也算）和图片，都是绝对路径。 */
  sources: readonly string[]
  images: readonly string[]
}

export async function readHostedTable(
  path: string,
  { format, version, root, objects, entities }: OcstateFile,
  project: Pick<ReturnType<typeof useProjectStore>, 'projectPath' | 'resolveResourcePathFromFile'>,
): Promise<HostedTable> {
  const files = new Map<string, ObjectFile>()
  const folders: string[] = []
  const directory = getPathDirectory(path)

  async function resolve(key: string, value: OcstateObject | string): Promise<[string, OcstateObject][]> {
    let object: OcstateObject | null = null
    if (typeof value === 'string') {
      try {
        const folder = project.resolveResourcePathFromFile(path, value)
        folders.push(folder)
        const file = await readObjectFolder(folder, project.projectPath.value)
        if (file) files.set(key, file)
        object = file
      } catch {
        // 指到项目外面的引用用不了，由画布画成占位框
      }
    } else object = withImageSources(value, (image) => {
      // 牌桌文件可能来自别人，不能借它把项目外的图片发出去
      const file = typeof image === 'string' ? resolveRelativePath(directory, image) : ''
      return isSameOrDescendantPath(file, project.projectPath.value) ? file : ''
    })
    // 只交出定义本身：所有加入的人都会收到，来源文档和本机的文件夹不能带上
    return object ? [[key, { slots: object.slots, faces: object.faces }]] : []
  }

  const resolved = Object.fromEntries((await Promise.all(Object.entries(objects).map(([key, value]) => resolve(key, value)))).flat())
  const images = [...new Set(Object.values(resolved).flatMap(({ faces }) => Object.values(faces ?? {}).flatMap(face => face?.image || [])))]
  const state: OcstateDocument = { format, version, root, objects: resolved, entities }
  // 没写对根时各家可能各猜各的，由这里定下来
  state.root = buildOcstateScene(state).root?.id ?? root
  return { state, objects: files, sources: [...folders, ...images], images }
}

/** 这个路径变了，会不会影响这些文件：可能是文件自己，也可能是它所在的文件夹整个改了名。 */
export const touchesAny = (path: string, sources: readonly string[]): boolean =>
  sources.some(source => isSameOrDescendantPath(source, path) || isSameOrDescendantPath(path, source))
