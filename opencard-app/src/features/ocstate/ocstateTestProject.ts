/** 牌桌测试共用的项目：内存里的磁盘（绝对路径 → 内容）和几个样例物体。只换掉最底下的文件接口，扫描、读取和解析都是真的。 */
import { ref } from 'vue'
import type { OcstateObject } from '../../entities/ocstate/ocstate'
import type { ProjectFileChange } from '../workspace/model/projectFileChange'
import { resolveResourcePath } from '../workspace/model/scopedResourcePath'

export const ROOT = '/p'
export const FIREBALL = 'objects/火球.ocobject'
export const ICE = 'objects/冰 v1.0.ocobject'

export const files = new Map<string, string>()
/** 读过的文件，按先后。 */
export const reads: string[] = []
export const fileChanges = ref<readonly ProjectFileChange[]>([])

/** 一张 60×90、两面的牌的 `object.json`。 */
export const cardObject = (extra: object = {}): string => JSON.stringify({
  format: 'ocobject', version: 1, amount: 1, ...extra,
  faces: { front: { w: 60, h: 90, image: 'front.png' }, back: { w: 60, h: 90, image: 'back.png' } },
})

/** 一张能随意摆放的桌子。 */
export const desk: OcstateObject = {
  slots: { area: {} },
  faces: { top: { w: 600, h: 400, image: 'desk.png', layout: { area: { x: 0, y: 0, w: 600, h: 400, arrange: 'free' } } } },
}

export function resetTestProject(): void {
  files.clear()
  reads.length = 0
  fileChanges.value = []
  files.set(`${ROOT}/${FIREBALL}/object.json`, cardObject({ amount: 3 }))
  files.set(`${ROOT}/${ICE}/object.json`, cardObject())
}

/** 替换 `@tauri-apps/plugin-fs`。 */
export const memoryFs = {
  async readTextFile(path: string): Promise<string> {
    reads.push(path)
    const content = files.get(path)
    if (content === undefined) throw new Error(`missing ${path}`)
    return content
  },
  async readDir(path: string) {
    const inside = [...files.keys()].filter(file => file.startsWith(`${path}/`)).map(file => file.slice(path.length + 1).split('/'))
    return [...new Map(inside.map(([name, ...rest]) =>
      [name, { name, isFile: !rest.length, isDirectory: rest.length > 0, isSymlink: false }])).values()]
  },
}

/** 替换 `useProjectStore`：只有牌桌用得到的几样。 */
const store = {
  projectPath: ref(ROOT),
  fileChanges,
  resolveResourcePathFromFile(_from: string, reference: string): string {
    const resolved = resolveResourcePath({ scopeRootPath: ROOT, projectRootPath: ROOT, reference })
    if (!resolved.ok) throw new Error(resolved.message)
    return resolved.value
  },
}
export const useTestProject = (): typeof store => store
